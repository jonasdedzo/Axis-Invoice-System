# AXIS — Invoice Control & Price Management System

> Automated invoice intake, PDF parsing, price validation, and multi-webshop pricing — built with **FastAPI** and **Next.js**.

AXIS ingests supplier invoices straight from your mailbox, parses the PDFs, cross-checks every line against your buying-price records, flags mismatches for review, and keeps prices in sync across all of your WooCommerce webshops — with currency conversion handled automatically against daily ECB rates.

---

## 📸 Screenshots

### Dashboard
A bird's-eye view of catalogue size, active webshops, pricing coverage, and per-shop product distribution.

![Dashboard](images/Screenshot_1.png)

### Products
Browse and filter products across every webshop, with live price, profit margin, cost status, buying price, and stock.

![Products](images/Screenshot_2.png)

### Invoice Control
The invoice queue with automated cross-checking — approve, dispute, or flag mismatched lines for review.

![Invoice Control](images/Screenshot_3.png)

### Platform Setup
Connect and manage multiple WooCommerce webshops, credentials, and currency configuration in one place.

![Platform Setup](images/Screenshot_4.png)

### Currency Configuration
Daily exchange rates pulled from the European Central Bank (ECB), with DKK as the base currency.

![Currency Configuration](images/Screenshot_5.png)

---

## ✨ Features

- **📧 Email Polling** — automatically polls Microsoft Graph API for invoice emails with PDF attachments.
- **📄 PDF Parsing** — extracts structured line-item data from PDF invoices using `pdfplumber` (with OCR fallback for scanned documents).
- **✅ Invoice Validation** — cross-checks invoice lines against buying-price records and supplier SKU mappings, within a configurable price tolerance.
- **⚖️ Mismatch Resolution** — accept, dispute, or override prices with a full audit log.
- **🛒 Multi-Webshop Pricing** — manage products and prices across multiple WooCommerce stores.
- **💱 Currency Conversion** — daily ECB exchange rates, normalised to a base currency (DKK).
- **🔐 Role-Based Auth** — JWT-based authentication with administrative roles (see [`docs/ROLES_AND_AUTH.md`](docs/ROLES_AND_AUTH.md)).
- **🔄 Real-time Updates** — Socket.IO for live re-parse/validation feedback without HTTP timeouts.

---

## 🏗️ Architecture

```
Invoice System/
├── backend/                  # FastAPI application
│   ├── api/v1/endpoints/     # auth, invoice, pricerecords, users, validation
│   ├── services/             # email polling, PDF parser, validation
│   ├── core/                 # config & logging
│   ├── models/ · schemas/    # data models & Pydantic schemas
│   ├── main.py               # app entry point (FastAPI + Socket.IO)
│   └── requirements.txt
├── frontend/                 # Next.js 16 + React 19 + Tailwind UI
├── docs/                     # roles, auth, DB migrations
├── Dockerfile                # multi-stage build (frontend + backend + nginx)
├── docker-compose.yml
└── nginx.conf
```

**Tech stack**

| Layer        | Technology                                                        |
|--------------|-------------------------------------------------------------------|
| Backend      | FastAPI · Uvicorn · Python 3.11 · Socket.IO                       |
| Frontend     | Next.js 16 · React 19 · TypeScript · Tailwind CSS 4              |
| Data / Auth  | Supabase (PostgREST) · JWT · bcrypt                              |
| Parsing / AI | pdfplumber · Pillow · OpenAI                                     |
| Integrations | Microsoft Graph API · WooCommerce · European Central Bank (ECB)  |
| Runtime      | Docker · nginx · Google Cloud Run                                |

---

## 🚀 Getting Started

### Prerequisites

- [Docker](https://www.docker.com/) & Docker Compose
- A [Supabase](https://supabase.com/) project (PostgREST + storage)
- Microsoft Graph API credentials (for email polling)
- An OpenAI API key

### 1. Clone

```bash
git clone https://github.com/jonasdedzo/Axis-Invoice-System.git
cd Axis-Invoice-System
```

### 2. Configure environment

Copy the example env file and fill in your secrets:

```bash
cp backend/env.example .env
```

Key variables (see [`backend/env.example`](backend/env.example) for the full list):

| Variable | Purpose |
|----------|---------|
| `SUPABASE_URL` / `SUPABASE_*_KEY` | Supabase project & service-role access |
| `GRAPH_TENANT_ID` / `GRAPH_CLIENT_ID` / `GRAPH_CLIENT_SECRET` | Microsoft Graph email polling |
| `INVOICE_MAIL_ADDRESS` | Mailbox to poll for invoices |
| `OPENAI_API_KEY` | LLM-assisted invoice extraction |
| `PRICE_TOLERANCE_PERCENT` | Allowed price variance before flagging a mismatch |

### 3. Run with Docker (recommended)

```bash
docker compose up --build
```

The app is served via nginx at **http://localhost:8080** (frontend + API behind one origin).

---

## 🧑‍💻 Local Development

Run the backend and frontend separately for hot-reload.

**Backend** (from the repo root):

```bash
pip install -r backend/requirements.txt
python -m uvicorn backend.main:app --reload --port 8000
```

**Frontend**:

```bash
cd frontend
npm install
npm run dev
```

The frontend dev server runs at **http://localhost:3000**.

---

## ☁️ Deployment (Google Cloud Run)

The included multi-stage [`Dockerfile`](Dockerfile) builds the Next.js frontend, installs the Python backend, and serves both behind nginx on the `PORT` Cloud Run provides.

```bash
# Build and deploy
gcloud run deploy invoice-processor \
  --source . \
  --region <your-region> \
  --allow-unauthenticated \
  --set-env-vars "$(cat .env | xargs | sed 's/ /,/g')"
```

Set `ENABLE_BACKGROUND_POLLING=False` on Cloud Run and trigger email polling via **Cloud Scheduler** instead of the in-process background worker. Health checks are exposed at `/health` (see [`app.yaml`](app.yaml)).

---

## 📚 Documentation

- [`backend/README.md`](backend/README.md) — backend service details
- [`docs/ROLES_AND_AUTH.md`](docs/ROLES_AND_AUTH.md) — roles & authentication
- [`DOCKERIZATION_CHECKLIST.md`](DOCKERIZATION_CHECKLIST.md) — containerisation notes

---

## 📝 License

This project is proprietary. All rights reserved.
