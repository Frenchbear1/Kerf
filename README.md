# Kerf — Lumber Lab

A mobile-first 3D woodworking planner. Log your lumber and tools, design pieces with slots, holes, miters and screws, test fit with true-to-scale objects (car keys, phone, mug…), then get a cut list, board layouts and step-by-step instructions with exact settings for *your* tools.

**Live:** https://frenchbear1.github.io/Kerf/

## Features
- **Lumber** – inventory of boards, scraps and sheets (actual sizes). Planner uses scraps first and tells you what to buy.
- **Tools** – miter/table/circular/track saws, jigsaw, band saw, router + bits, drills, pocket-hole jig, chisels, clamps… Kerf, capacities and bit sizes shape every step.
- **Design** – 3D editor (CSG cuts), drag to move with snapping/stacking, auto-fit slot patterns, fill slots with objects and fit checks.
- **Build** – cut list, board layouts with kerf, step player (tool settings, wood placement, marks, diagrams, safety, checks), STL/OBJ/project export, printable plan.
- **AI** – New design or **Edit this build** (only the change you ask for, with a review of every difference before applying). Builds a prompt with your lumber, tools and design; paste the reply back to load it in 3D.
- **Scan from photos** – photograph your tools (spec plates) or lumber pile; an AI identifies them and fills your Tools/Lumber lists after you confirm.

Everything saves locally in the browser. Add to Home Screen for a full-screen app.

## Develop
```bash
npm install
npm run build   # bundles src/ into a single self-contained index.html
```
`index.html` at the repo root is the built app served by GitHub Pages (deploy from branch `main`, folder `/`). No GitHub Actions workflow needed.
