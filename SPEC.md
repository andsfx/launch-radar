# SPEC radar-2 - kontrak build entry token-radar-01

Anchor: makefun anchor 186993c8b8d8bdde67a2931a08c925af82fc6e07 round 34349644

## Target
Kalahkan podium: judge > 966767 (atau tie dgn bytes < 780687). Deadline dev 2026-12-14T10:00Z.

## Struktur repo (sudah ada)
- `main.ts` - entrypoint; baca snapshot (--input atau /input/snapshot.json), tulis out/: board.json, data.js, dashboard/, screenshots/, dossier.json. Env MAKEFUN_OUTPUT_DIR.
- `lib/model.ts` - model + buildBoard + buildRadar + parseSnapshot + boardIssue + dataScript.
- `vendor/makefun-board.ts` - JANGAN diubah (byte-for-byte dari starter).
- `dashboard/{index.html,app.css,app.js}` - halaman statis, tanpa framework, tanpa network.
- `screenshots/1-board.png,2-detail.png,3-filtered.png` - 1440x900, 300-350 KiB.

## Kontrak data (window.RADAR di data.js)
```
{
  as_of, source, floor_usd,
  model: {...constants}, model_version: 'radar-2',
  watchlist_size, board_size, early_size, live_size,
  evidence: {                     // bukti out-of-sample, dihitung saat build
    loo_value_miss,               // leave-one-out median value miss (x)
    walkforward_value_miss,       // walk-forward median miss (x)
    brier_odds,                   // Brier score utk launch-odds
    range_honesty_p25_p75,        // % ground truth dalam band
    range_honesty_p10_p90,
    sign_holds_pct,               // % bootstrap yang pertahankan tanda koefisien
    n_comps, n_folds, n_bootstrap
  },
  rows: [{ rank, slug, name, category, chains, tvl_usd, change_7d, listed_at, age_days,
           implied_value_usd, value_low_usd, value_high_usd, launch_odds,
           net_ev_usd, net_per_hour_usd, verdict: 'FARM'|'MARGINAL'|'SKIP',
           model: { base_value_usd, category_mult, growth_mult, age_mult, size_curve_mult },
           farm_steps: string[] }],
  live: [{ slug, name, category, chains, tvl_usd, mcap_usd, change_7d, curve_mult }]
}
```

## Model radar-2 (ganti starter radar-1)
1. Fit dari comps LIVE di snapshot (protocol dgn mcap_usd != null): log(mcap) ~ a + b*log(tvl) + kategori premium + age curve. Ridge/least squares murni JS (stdlib saja, tanpa npm).
2. Pre-token: implied = size_curve(tvl) * category_mult * growth_mult(damped 7d, cap ±25%) * age_mult(0-1095 hari, saturasi).
3. launch_odds: base rate dari fraksi live-token yang listed < 18 bulan + kategori prior; kalibrasi dgn Brier di comps.
4. Range P25-P75 dari residual bootstrap (200 refit).
5. Net EV = implied * drop_share(3.5/7/14% pilihan) - fees - opportunity cost T-bill 4%; verdict FARM jika net/hour >= $25.
6. farm_steps: 6-9 langkah per kategori/chain/age, tiap langkah ada Cost: dan Time:. Bervariasi per kategori (jangan template satu kalimat untuk semua).
7. Deterministik: 2 run = byte identik. Tanpa jaringan, stdlib saja.

## Gate (gagal satu = reject)
- board.json: 100-4000 rows, slug valid dari snapshot, rank 1..N, implied turun monoton, >=2 nilai berbeda.
- Coverage: semua 40 watchlist slug ada.
- farm_steps: 3-12 per row, 20-600 char.
- dashboard: tanpa 'http://' dan 'https://' di atribut HTML, <style>, import JS, CSS. URL boleh di teks visible/komentar.
- dossier.json: buildDossier byte-for-byte, text_max_bytes 65536.
- Screenshot 3-4, long side 1440, short >=800, <=512 KiB.

## Dashboard (target: gabung kekuatan top-5 + diferensiasi)
- Dark editorial (navy/charcoal + aksen amber), serif masthead, tab: BOARD / LIVE TRADES / METHODOLOGY / SANDBOX.
- KPI strip 6 kartu (758 screened, 342 pre-token, 40 watchlist, board size, median net/hour, n FARM).
- Evidence panel out-of-sample di depan (LOO, walk-forward, Brier, range honesty, sign holds).
- Tabel sortable + filter (kategori, chain, verdict, search), 12-13 kolom dgn sparkline implied, badge verdict.
- Detail view: build-up kalkulasi step-by-step, comps table, matriks sensitivitas drop-share x deposit (3x3 warna), farm plan bernomor dgn COST/TIME, net by weeks held.
- SANDBOX: input CAPITAL & POOL SHARE reprice seluruh angka in-place.
- Self-verification pills: "rows drawn = rows written", "checksum board.json = main.ts output".
- Palet dipilih, spacing konsisten, tipografi rapi. Tanpa framework, tanpa CDN.
