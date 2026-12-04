# TX-BPH-02 · Cold Chain Failure Risk Prediction System for Biologic Drug Distribution in Eastern India

## Quick Start (3 Commands)

1. **Start Backend Stack (PostgreSQL 16 + Redis 7 + FastAPI):**
   ```bash
   cd tx-bph-02-backend && docker compose up -d --build
   ```
   Backend runs at `http://localhost:8080`.

2. **Start Frontend Dashboard (React 19 + Vite):**
   ```bash
   npm install && npm run dev
   ```
   Dashboard runs at `http://localhost:5173` (Public Batch Verification at `http://localhost:5173/verify`).

3. **Stream 1-Minute Edge Hardware Simulation Data:**
   ```bash
   cd tx-bph-02-backend && python3 scripts/hardware_sim_1min.py --shipment-id SHIP-SIM-LIVE-01 --drug adalimumab --scenario all_scenarios --speed 60x --ticks 30
   ```

## Verification Commands
- **Backend tests:** `cd tx-bph-02-backend && docker compose exec -T backend pytest -v`
- **Frontend checks:** `npm run typecheck && npm run test:run && npm run build`
