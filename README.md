# CHHAAYA

**CHHAYA** — Climate & Habitat Health Analytics for Urban Adaptation.

## Project Structure

```text
CHHAAYA/
├── CHHAYA_Project_Context.md   # Shared project context & technical brief
├── frontend/                   # React + Vite + Tailwind CSS v4 landing page & UI
│   ├── public/                 # Static assets and imagery
│   ├── src/
│   │   ├── app/                # App shell, routes, and Home landing page
│   │   ├── App.tsx
│   │   ├── index.css
│   │   └── main.tsx
│   ├── index.html
│   ├── package.json
│   ├── tsconfig.json
│   └── vite.config.ts
└── README.md
```

## Running the Frontend

```powershell
cd frontend
npm install
npm run dev
```

To create a production build:

```powershell
cd frontend
npm run build
```
