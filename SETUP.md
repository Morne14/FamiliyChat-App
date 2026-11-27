# FamilyChat — Setup Guide

## Prerequisites

- Node.js 20+
- PostgreSQL 14+ (or Docker)
- Expo CLI: `npm install -g expo-cli`
- iOS Simulator or Android Emulator (or Expo Go app on device)

---

## Backend Setup

```bash
cd backend
cp .env.example .env
# Edit .env — fill in your DB, JWT secrets, SMTP, and Cloudinary values

npm install
npx prisma migrate dev --name init
npx prisma db seed          # creates admin@family.local / admin123
npm run dev
```

Server starts at **http://localhost:3000**

### Quick start with Docker

```bash
# From repo root
docker-compose up -d
```

---

## Mobile Setup

```bash
cd mobile
cp .env.example .env
# Set EXPO_PUBLIC_API_URL to your backend IP
# e.g. http://192.168.1.100:3000/api  (use your LAN IP for physical devices)

npm install
npx expo start
```

- Press **i** for iOS Simulator
- Press **a** for Android Emulator
- Scan QR with **Expo Go** on your phone

---

## First Login

After seeding, log in with:
- **Email:** admin@family.local
- **Password:** admin123

Then go to **Settings → Manage Family** to add family members.

---

## Adding Family Members

As Admin you have two ways:
1. **App:** Settings → Manage Family → (future: invite link)
2. **Seed/API:** `POST /api/admin/users` with name, email, password, role

### Creating a child account

```json
POST /api/admin/users
{
  "name": "Child Name",
  "email": "child@family.local",
  "password": "password123",
  "role": "MEMBER",
  "isChild": true
}
```

Then approve contacts for them at **Admin → Child Safety**.

---

## Environment Variables (Backend)

| Variable | Description |
|---|---|
| `DATABASE_URL` | PostgreSQL connection string |
| `JWT_ACCESS_SECRET` | Secret for access tokens (change in prod!) |
| `JWT_REFRESH_SECRET` | Secret for refresh tokens (change in prod!) |
| `SMTP_HOST/PORT/USER/PASS` | Email for password resets |
| `EMAIL_FROM` | From address for emails |
| `CLOUDINARY_*` | Optional: use Cloudinary instead of local disk |
| `MAX_FILE_SIZE` | Max upload size in bytes (default 50MB) |

---

## Architecture

```
family-chat/
├── backend/                  Node.js + Express + Prisma + Socket.io
│   ├── prisma/schema.prisma  Database schema
│   ├── src/
│   │   ├── controllers/      Business logic
│   │   ├── routes/           Express routes
│   │   ├── middleware/       Auth, validation, upload, rate limiting
│   │   ├── services/         Email + Push notification helpers
│   │   ├── socket/           Socket.io real-time handlers + call signalling
│   │   └── utils/            JWT helpers, Zod validators
│   └── Dockerfile
│
├── mobile/                   React Native (Expo)
│   ├── App.js                Entry point
│   └── src/
│       ├── api/              Axios API clients
│       ├── contexts/         Auth, Socket, Theme
│       ├── navigation/       React Navigation stack
│       ├── screens/          All app screens
│       ├── components/       Reusable UI (bubbles, avatar, input)
│       ├── store/            Zustand global state
│       ├── theme/            Light/dark colour tokens
│       └── utils/            Formatters, helpers
│
└── docker-compose.yml
```

---

## Security Notes

- JWT access tokens expire in **15 minutes**; refresh tokens in **30 days**
- Auth endpoints are rate-limited to **10 requests / 15 minutes**
- All file uploads are MIME-validated and size-capped
- Child accounts are restricted **server-side** — UI restrictions alone are not sufficient
- Password reset tokens are single-use and expire in **1 hour**
- CORS is restricted to `CLIENT_URL`
