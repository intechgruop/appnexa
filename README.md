# AppNexa — Full Source Code Repository

Clean, GitHub-ready monorepo containing all frontend panels and backend servers for **AppNexa**.

## Repository Structure

| Directory | Description | Tech Stack |
| :--- | :--- | :--- |
| `user/` | Public AppNexa Storefront & User Panel (`frontend-source/`) | React + Vite + Firebase |
| `developer/` | Developer Portal & Payouts (`frontend-source/`) | React + Vite + Firebase |
| `admin/` | Public Admin Panel (`frontend-source/`) | React + Vite + Firebase |
| `private-store/` | Private Storefront (`frontend-source/`) | React + Vite + Firebase |
| `private-admin/` | Private Store Admin Panel (`frontend-source/`) | React + Vite + Firebase |
| `payment-server/` | Payment Verification, Ledger & Settlement Server + Dashboard | TypeScript / Node.js |
| `main-server/` | AppNexa Main Backend Server (`AppNexa-Main-Server`) | Node.js |

## Getting Started

### Frontend Panels (`user`, `developer`, `admin`, `private-store`)
```bash
cd user/frontend-source   # or developer, admin, private-store
npm install
npm run dev               # local dev server
npm run build             # production build -> dist/
```

### Private Admin (`private-admin`)
```bash
cd private-admin
npm install
npm run dev
npm run build
```

### Payment Server (`payment-server`)
```bash
cd payment-server
cp .env.example .env
# Add your environment variables & generate/configure your master key
npm install
npm run build
npm start
```

### Main Server (`main-server`)
```bash
cd main-server
cp .env.example .env
# Configure your environment variables in .env
npm install
npm start
```

## Security Notes for GitHub
- Compiled build folders (`dist/`, `assets/`) and `node_modules/` have been excluded.
- Sensitive runtime files (such as `payment-server/keys/payment-master.key` and `.env` files) were stripped before packaging and are ignored by `.gitignore`.
- Always keep real API keys, `.env` files, and `*.key` / `*.pem` files out of version control.
