# E-comus E-Commerce API

Backend REST API for an online store: accounts, catalog, product image galleries, cart, checkout, orders and reviews.

Built with **Node.js / Express 5**, **Prisma ORM** and **PostgreSQL**. Product images are stored on **Cloudinary**.

## Contents

1. [Features](#features)
2. [Tech stack](#tech-stack)
3. [Quick start (local)](#quick-start-local)
4. [Environment variables](#environment-variables)
5. [Product images](#product-images)
6. [API reference](#api-reference)
7. [Responses and errors](#responses-and-errors)
8. [Testing](#testing)
9. [Deployment](#deployment)
10. [Project structure](#project-structure)
11. [Troubleshooting](#troubleshooting)

## Features

- **Accounts and roles**: register, verify the email with a 6-digit code, and log in with httpOnly JWT cookies. Roles: `USER` (shopper), `SELLER` (runs a shop), `ADMIN` (full control).
- **Shops (marketplace)**: sellers open a shop when they register (`role: SELLER` + `shopName`) or later. Each seller manages only their own shop's products and variants, sees their shop's orders and sales stats, and ships their orders. Admins can suspend a shop, which hides it and its products.
- **User management**: admins list, search and inspect users and change roles.
- **Catalog**: categories and products with search, brand, price and category filters, and pagination.
- **Variants**: color, size and SKU per product, each with its own price, stock, images and thumbnail.
- **Image galleries**: every product has at least 4 image views and a thumbnail (see [Product images](#product-images)).
- **Cart and checkout**: add, update and remove items, then check out with a shipping address. "Buy now" skips the cart.
- **Safe stock handling**: stock is reserved (decremented) atomically at checkout, so concurrent orders can never oversell. Cancelling an order, or leaving it unpaid past `ORDER_PAYMENT_TIMEOUT_MINUTES` (default 30), puts the stock back.
- **Dummy payments**: card payments with Luhn/expiry/CVC checks and test cards for success and declines. No real money moves; only the card brand and last 4 digits are stored.
- **Orders**: `PENDING` (awaiting payment) -> `PAID` -> `SHIPPED` -> `DELIVERED`, or `CANCELLED` (restocked, and refunded if it was paid). Customers can cancel before shipping.
- **Reviews**: comments with 1-5 star ratings, average rating per product, like/dislike reactions and replies.
- **Operations**: audit log of admin actions, Swagger UI at `/api-docs`, health check at `/health`, graceful shutdown.

## Tech stack

| Area | Technology |
| --- | --- |
| Runtime | Node.js 20 or newer (Docker image uses Node 22) |
| Web framework | Express 5 |
| Database | PostgreSQL 14 or newer |
| ORM and migrations | Prisma 5 |
| Validation | Zod |
| Security | Helmet, CORS allow-list, bcryptjs password hashing, JWT |
| File uploads | Multer + Cloudinary |
| API docs | Swagger (OpenAPI 3) |

## Quick start (local)

Requirements: Node.js 20+, and Docker (or any PostgreSQL server).

```bash
# 1. Configure
cp .env.example .env

# 2. Start PostgreSQL
docker run -d --name ecomus-pg -p 5432:5432 \
  -e POSTGRES_USER=ecomus -e POSTGRES_PASSWORD=ecomus -e POSTGRES_DB=ecomus \
  postgres:16-alpine

# 3. Install, create tables, add sample data
npm install          # also generates the Prisma client
npm run db:deploy    # apply migrations
npm run seed         # real demo marketplace: admin, 5 shops, 46 products, reviews, orders

# 4. Run
npm run dev
```

Open http://localhost:3000/api-docs. The seeded admin account is `SEED_ADMIN_EMAIL` / `SEED_ADMIN_PASSWORD` from your `.env` (default `admin@admin.com` / `admin123`).

**Seed data** (`prisma/data/catalog.json`): 46 real products (names, brands, prices, descriptions with warranty/shipping/returns, 4-6 real photos each) from the [DummyJSON](https://dummyjson.com/docs/products) demo catalogue, in 14 categories; 5 seller shops (e.g. `gadget.galaxy@example.com`) and 101 customers, all with password `SEED_DEMO_PASSWORD` (default `Demo@1234`; random in production when unset); size and storage variants; 138 reviews with ratings, likes and seller replies; and 27 sample orders across every status with matching payments and stock. Images load from `cdn.dummyjson.com`.

### npm scripts

| Script | Purpose |
| --- | --- |
| `npm start` | Start the server |
| `npm run dev` | Start with auto-reload on file changes |
| `npm run db:migrate` | Create a new migration after editing `prisma/schema.prisma` (development) |
| `npm run db:deploy` | Apply pending migrations (CI and production) |
| `npm run seed` | Recreate the demo marketplace and the admin account. Destructive: deletes all products, categories, orders and payments (accounts are kept) |
| `npm test` | Run the end-to-end tests against a running server |

## Environment variables

Templates: `.env.example` (development) and `.env.production.example` (production). Real `.env*` files are git-ignored.

| Variable | Required | Default | Description |
| --- | --- | --- | --- |
| `DATABASE_URL` | Yes | | PostgreSQL connection string, e.g. `postgresql://user:pass@host:5432/db?schema=public`. Add `&sslmode=require` for managed databases |
| `JWT_SECRET` | Yes (production) | dev-only value | Random string of at least 32 characters |
| `ORDER_PAYMENT_TIMEOUT_MINUTES` | No | `30` | How long checkout reserves stock while waiting for payment |
| `PAYMENT_CURRENCY` | No | `USD` | Currency recorded on payments |
| `JWT_ACCESS_EXPIRES_IN` | No | `15m` | Access token lifetime, e.g. `15m`, `1h` |
| `REFRESH_TOKEN_EXPIRES_DAYS` | No | `7` | Refresh token lifetime in days |
| `PASSWORD_RESET_EXPIRES_MINUTES` | No | `30` | Reset link lifetime |
| `PASSWORD_RESET_URL` | No | `http://localhost:5173/reset-password` | Frontend page the reset email links to (`?token=...`) |
| `BREVO_API_KEY` | Yes (production) | none | Brevo API key (SMTP & API > API Keys) for verification codes and reset links. Without it, development prints emails to the console |
| `MAIL_FROM_EMAIL`, `MAIL_FROM_NAME` | Yes (production) | `no-reply@example.com`, `E-comus` | Sender; the email must be a verified sender or domain in Brevo |
| `APP_NAME` | No | `E-comus` | Product name used in emails |
| `EMAIL_OTP_EXPIRES_MINUTES` | No | `10` | Verification code lifetime |
| `COOKIE_SECURE` | No | `true` in production | Send auth cookies over HTTPS only |
| `COOKIE_SAMESITE` | No | `lax` | Use `none` when the frontend is on a different site than the API |
| `COOKIE_DOMAIN` | No | none | e.g. `.example.com` to share cookies across subdomains |
| `CORS_ORIGIN` | Recommended | any origin in dev, same-origin in production | Comma-separated list of allowed frontend URLs (needed for cookie auth from another origin; other origins are refused on POST/PUT/PATCH/DELETE) |
| `PORT` | No | `3000` | HTTP port |
| `NODE_ENV` | No | `development` | Set to `production` in production |
| `API_BASE_URL` | No | current host | Public URL shown in Swagger |
| `CLOUDINARY_CLOUD_NAME` | For uploads | | Cloudinary credentials. Without them, file uploads return `503` |
| `CLOUDINARY_API_KEY` | For uploads | | |
| `CLOUDINARY_API_SECRET` | For uploads | | |
| `MIN_PRODUCT_IMAGES` | No | `4` | Minimum images per product gallery |
| `MAX_PRODUCT_IMAGES` | No | `10` | Maximum images per product gallery |
| `SEED_ADMIN_EMAIL` | For seeding | `admin@admin.com` | Admin account created by the seed |
| `SEED_ADMIN_PASSWORD` | For seeding | `admin123` | Change this before going live |
| `SEED_DEMO_PASSWORD` | For seeding | `Demo@1234` (random in production) | Password of the demo seller and customer accounts |
| `POSTGRES_USER` / `POSTGRES_PASSWORD` / `POSTGRES_DB` | Docker Compose only | `ecomus` / none / `ecomus` | Credentials of the bundled database |
| `RUN_MIGRATIONS` | Docker only | `true` | Apply migrations when the container starts |
| `SEED_ON_START` | Docker only | `false` | Seed on container start. First deploy only: destructive |

In production the server refuses to start if `DATABASE_URL` is missing, or if `JWT_SECRET` is shorter than 32 characters or still a placeholder.

## Product images

- A product's gallery holds **4 to 10 images**. Each image has a **view**: `FRONT`, `BACK`, `LEFT`, `RIGHT`, `TOP`, `BOTTOM`, `DETAIL`, `LIFESTYLE` or `OTHER`. Images without a view are labelled automatically in that order.
- Every product has a **thumbnail**. You can upload one, pick a gallery image, or give a URL. If none is set, a 400x400 crop of the first image is used.
- Images can be added in two ways:
  - **As URLs** in the JSON body when creating or updating a product (`images` array, at least 4 items).
  - **As files** (JPG, PNG or WEBP, max 5 MB each) uploaded to Cloudinary through `POST /api/admin/products/:id/images`.
- You can create a product with no images and upload them later. The first upload must contain at least 4 files.
- Deleting an image is refused if it would leave fewer than 4. If the deleted image was the thumbnail, the thumbnail moves to the next image.
- Every product response includes `thumbnail`, `imageCount` and `galleryComplete` (`true` when the product has at least 4 images).

Upload example:

```bash
curl -X POST http://localhost:3000/api/admin/products/<productId>/images \
  -H "Authorization: Bearer <admin token>" \
  -F images=@front.jpg -F images=@back.jpg -F images=@left.jpg -F images=@right.jpg \
  -F thumbnail=@thumb.jpg \
  -F views=FRONT,BACK,LEFT,RIGHT
```

## API reference

All IDs are UUIDs. Login and register set two httpOnly cookies: `access_token` (15-minute JWT with the user's id, email and role) and `refresh_token` (7 days, rotated on every refresh, only sent to `/api/auth/users/*`). Browsers must send requests with `credentials: 'include'`. When a call returns 401 with `code: "TOKEN_EXPIRED"`, call `POST /api/auth/users/refresh` and retry. Tokens are never put in response bodies and the API accepts them only from the cookies; responses carry a short message plus a small confirmation flag in `data` (e.g. `{ "authenticated": true }`, `{ "verificationRequired": true }`); the profile comes from `GET /me`. New accounts must verify their email with a 6-digit code before they can log in. Full request and response schemas are in Swagger at `/api-docs`.

Access: **Public** = no token, **User** = any logged-in user, **Admin** = admin only, **Admin/Seller** = admin or seller.

### Auth

| Method | Path | Access | Description |
| --- | --- | --- | --- |
| POST | `/api/auth/users/register` | Public | Create an account. Customers need only `email` + `password`; sellers add `role: SELLER` and `shopName` (`email`, `password` ≥ 8 chars with a letter and a number, optional `role`: `USER` or `SELLER`) and email a 6-digit code. Same answer if the email is taken |
| POST | `/api/auth/users/verify-email` | Public | Verify with the code (`email`, `code`) and sign in. Pasted codes with spaces/dashes are accepted. 10 minutes, 5 attempts |
| POST | `/api/auth/users/resend-verification` | Public | New code (`email`). Max 1 per minute, 5 per hour |
| POST | `/api/auth/users/login` | Public | Sign in: sets the auth cookies. Unverified accounts get 403 `EMAIL_NOT_VERIFIED` and a new code |
| POST | `/api/auth/users/refresh` | Refresh cookie | Rotate the refresh token, get a new access token. Re-using an old refresh token signs out that whole session |
| POST | `/api/auth/users/logout` | Public | Sign out this device (revokes its refresh token, clears cookies) |
| POST | `/api/auth/users/logout-all` | User | Sign out every device and invalidate all issued access tokens |
| POST | `/api/auth/users/forgot-password` | Public | Send a reset link (`email`). Always answers 200 with the same message. The token goes out only by email (logged to the console in development until an email provider is set up) |
| POST | `/api/auth/users/reset-password` | Public | Set a new password (`token`, `password`). Single-use, expires after 30 minutes, signs out every device |
| POST | `/api/auth/users/change-password` | User | Change password (`currentPassword`, `newPassword`). Signs out other devices |
| GET | `/api/auth/users/me` | User | Current user's profile |
| GET | `/api/auth/users/sessions` | User | Active sessions (devices) |

### Categories

| Method | Path | Access | Description |
| --- | --- | --- | --- |
| GET | `/api/categories` | Public | List categories (`page`, `limit`) |
| POST | `/api/categories` | Admin | Create a category |
| PUT | `/api/categories/:id` | Admin | Update a category |
| DELETE | `/api/categories/:id` | Admin | Delete a category (refused while it has products) |

### Products

| Method | Path | Access | Description |
| --- | --- | --- | --- |
| GET | `/api/public/products` | Public | Browse products, no login. `page`, `limit` (max 100), `sort` (`newest`, `oldest`, `price_asc`, `price_desc`, `popular`, `name`), filters `search` (or `q`: matches product name, description, brand, category and shop name), `categoryId`, `shopId`, `brand`, `minPrice`, `maxPrice`, `inStock=true`. Returns `data: [products]` and `pagination: { page, limit, total, pages, hasNextPage, hasPrevPage }` |
| GET | `/api/public/products/:id` | Public | Product with images, variants, thumbnail and average rating |
| GET | `/api/public/products/category/:categoryId` | Public | Products in a category |
| POST | `/api/admin/products` | Admin/Seller | Create a product (optionally with images and variants). A seller's product goes into their shop; an admin may pass `shopId` |
| PATCH | `/api/admin/products/:id` | Admin/Owner | Update a product |
| DELETE | `/api/admin/products/:id` | Admin/Owner | Delete a product (refused if it appears in orders: set stock to 0 instead) |
| POST | `/api/admin/products/:id/images` | Admin/Owner | Upload gallery images and an optional thumbnail (multipart) |
| DELETE | `/api/admin/products/:id/images/:imageId` | Admin/Owner | Delete one gallery image |
| PATCH | `/api/admin/products/:id/thumbnail` | Admin/Owner | Set the thumbnail: `thumbnail` file, or JSON `{ "imageId": "..." }` or `{ "url": "..." }` |

**Owner** = the seller whose shop the product belongs to. Products of suspended shops are hidden from the public endpoints. `GET /api/public/products` also accepts `shopId`.

### Variants

| Method | Path | Access | Description |
| --- | --- | --- | --- |
| GET | `/api/public/products/:id/variants/:variantId` | Public | Get a variant |
| POST | `/api/public/products/:id/variants` | Admin/Owner | Add a variant (`color`, `sku`, `price`, `stock`, optional `size`, `images`, `thumbnail`) |
| PATCH | `/api/public/products/:id/variants/:variantId` | Admin/Owner | Update a variant |
| DELETE | `/api/public/products/:id/variants/:variantId` | Admin/Owner | Delete a variant (refused if it appears in orders) |

### Shops

| Method | Path | Access | Description |
| --- | --- | --- | --- |
| GET | `/api/shops` | Public | Active shops (`search`, `page`, `limit`) with product counts |
| GET | `/api/shops/:idOrSlug` | Public | One shop |
| GET | `/api/shops/:idOrSlug/products` | Public | A shop's products |
| POST | `/api/shops` | User | Open a shop (`name`, optional `description`, `logo`); the user becomes a `SELLER` |
| GET | `/api/shops/me` | Seller | My shop and stats (products, out of stock, orders sold, units sold, revenue) |
| PATCH | `/api/shops/me` | Seller | Update my shop |
| GET | `/api/shops/me/orders` | Seller | Orders with my items (only my lines; shipping address once paid; buyer email masked) |
| PATCH | `/api/shops/:id/status` | Admin | `ACTIVE` or `SUSPENDED` |

Sellers can also open their shop at sign-up: `POST /api/auth/users/register` with `"role": "SELLER", "shopName": "..."`.

### Users (admin)

| Method | Path | Access | Description |
| --- | --- | --- | --- |
| GET | `/api/admin/users` | Admin | List users (`search` by email, `role`, `verified`, `page`, `limit`) with shop and order count |
| GET | `/api/admin/users/:id` | Admin | One user with their shop and 10 latest orders |
| PATCH | `/api/admin/users/:id/role` | Admin | Change role (not your own; shop owners stay `SELLER`) |

### Cart

| Method | Path | Access | Description |
| --- | --- | --- | --- |
| GET | `/api/auth/cart` | User | View the cart (items, thumbnails, totals, stock status) |
| POST | `/api/auth/cart/items` | User | Add an item (`productId`, `quantity`, and `variantId` if the product has variants) |
| PATCH | `/api/auth/cart/items/:itemId` | User | Change quantity |
| DELETE | `/api/auth/cart/items/:itemId` | User | Remove an item |
| DELETE | `/api/auth/cart` | User | Empty the cart |

### Orders

| Method | Path | Access | Description |
| --- | --- | --- | --- |
| POST | `/api/auth/orders/buy` | User | Buy one product now and pay (`productId`, `quantity`, `variantId`?, `shippingAddress`, `card`) |
| POST | `/api/auth/orders` | User | Check out the cart and pay (`shippingAddress`, `card`) |
| POST | `/api/auth/orders/:id/pay` | User | Retry payment for an order whose card was declined |
| POST | `/api/auth/orders/:id/cancel` | User | Cancel my order before it ships (restock, refund if paid) |
| GET | `/api/auth/orders` | User | My orders (`status`, `page`, `limit`), with payments |
| GET | `/api/auth/orders/:id` | User | One order (own orders only; admins see all) |
| GET | `/api/auth/orders/admin/all` | Admin | All orders (`status`, `userId`, `page`, `limit`) |
| PATCH | `/api/auth/orders/:id/status` | Admin/Seller | `PAID -> SHIPPED -> DELIVERED`; admins can also cancel. Sellers only for orders made up entirely of their items |

`shippingAddress`: `{ fullName, phone, line1, line2?, city, state?, postalCode?, country }`. Admin accounts cannot place orders, and sellers cannot buy from their own shop.

**Purchase flow**: browsing is open; buying needs a login, and you pay as part of the purchase. Buy now and checkout reserve the stock and charge the card in the same request:

```json
{
  "shippingAddress": { "fullName": "Jane Doe", "phone": "+250 788 000 000", "line1": "KG 7 Ave 12", "city": "Kigali", "country": "Rwanda" },
  "card": { "number": "4242 4242 4242 4242", "expMonth": 12, "expYear": 2030, "cvc": "123" }
}
```

Paid: `201`, `data: { paid: true, order }` with the order `PAID`. A malformed card is rejected with `422` before anything is reserved.

| Test card | Result |
| --- | --- |
| `4242 4242 4242 4242` (or any other valid number) | Paid |
| `4000 0000 0000 0002` | 402 `card_declined` |
| `4000 0000 0000 9995` | 402 `insufficient_funds` |
| `4000 0000 0000 0069` | 402 `expired_card` |
| `4000 0000 0000 0127` | 402 `incorrect_cvc` |

On a decline the response is `402` with `data: { paid: false, orderId, expiresAt }`: the order stays `PENDING` with its stock reserved, and the customer retries with `POST /api/auth/orders/:id/pay { "card": {...} }`. If it is not paid by `expiresAt`, a background job cancels it and restocks the items.

### Comments and reviews

| Method | Path | Access | Description |
| --- | --- | --- | --- |
| GET | `/api/public/comments?productId=` | Public | Comments for a product, with replies and like/dislike counts |
| POST | `/api/public/comments` | User | Post a comment (`productId`, `content`, optional `rating` 1-5) |
| POST | `/api/public/comments/:id/react` | User | `{ "type": "LIKE" }` or `DISLIKE`. Sending the same type again removes it |
| POST | `/api/public/comments/:id/replies` | User | Reply to a comment |
| DELETE | `/api/public/comments/:id` | User | Delete a comment (author or admin) |

### System

| Method | Path | Description |
| --- | --- | --- |
| GET | `/health` | `200` when the API and database are up, `503` if the database is unreachable |
| GET | `/api-docs` | Swagger UI |

### Example: create a product with a 4-view gallery

`POST /api/admin/products`

```json
{
  "name": "PS5 Pro",
  "description": "Gaming console",
  "categoryId": "<category id>",
  "brand": "Sony",
  "price": 699.99,
  "stock": 50,
  "images": [
    { "url": "https://res.cloudinary.com/demo/image/upload/sample.jpg", "view": "FRONT" },
    { "url": "https://res.cloudinary.com/demo/image/upload/a_hflip/sample.jpg", "view": "BACK" },
    { "url": "https://res.cloudinary.com/demo/image/upload/c_fill,g_west,w_800,h_800/sample.jpg", "view": "LEFT" },
    { "url": "https://res.cloudinary.com/demo/image/upload/c_fill,g_east,w_800,h_800/sample.jpg", "view": "RIGHT" }
  ],
  "variants": [
    { "color": "White", "size": "Standard", "sku": "PS5-PRO-W", "price": 699.99, "stock": 20 }
  ]
}
```

## Responses and errors

Successful responses:

```json
{ "success": true, "message": "Product fetched.", "data": { "product": { } } }
```

Paginated lists:

```json
{ "success": true, "data": [ ], "pagination": { "page": 1, "limit": 12, "total": 50, "pages": 5 } }
```

Errors:

```json
{ "success": false, "message": "Validation failed.", "errors": [ { "path": "price", "message": "..." } ] }
```

| Status | Meaning |
| --- | --- |
| 400 | Bad request: invalid ID, not enough stock, fewer than 4 images, empty cart |
| 401 | Missing, invalid or expired token, or wrong credentials |
| 403 | Logged in but not allowed (wrong role, someone else's order) |
| 404 | Resource or route not found |
| 409 | Conflict: duplicate value, or the record is still used by orders |
| 415 | Unsupported image file type |
| 422 | Request body failed validation |
| 503 | Image uploads not configured, or database unreachable (`/health`) |
| 500 | Unexpected server error (details hidden in production) |

## Testing

`test/e2e.test.js` runs against a running, seeded server and covers auth, categories, products and image rules, cart, checkout, cancellation and restock, comments and validation.

```bash
API_URL=http://localhost:3000 ADMIN_EMAIL=admin@admin.com ADMIN_PASSWORD=admin123 npm test
```

Without `API_URL` the tests are skipped.

## Deployment

### Requirements

- **PostgreSQL 14+**: the `db` service bundled in `docker-compose.yml`, or a managed database (Neon, Supabase, AWS RDS, Render, Railway and others).
- **Cloudinary account** for image file uploads.
- **Production environment file**: copy `.env.production.example` to `.env.production` and fill in every value (see [Environment variables](#environment-variables)).
- **HTTPS**: put the API behind a reverse proxy or platform load balancer that terminates TLS.
- **Health check**: `GET /health` on port `3000`.

### Option 1: Docker Compose (API + PostgreSQL)

```bash
cp .env.production.example .env.production   # fill in the values
docker compose --env-file .env.production up --build -d
docker compose logs -f app
```

When the container starts it applies database migrations, then starts the server as a non-root user. To load sample data once on the first deploy:

```bash
docker compose exec app node prisma/seed.js
```

### Option 2: Docker with a managed database

Set `DATABASE_URL` in `.env.production` (with `sslmode=require`) and start only the app:

```bash
docker compose --env-file .env.production up --build -d --no-deps app
```

### Option 3: Platform as a service (Render, Railway, Fly.io and others)

- Deploy from the `Dockerfile`. Without Docker: build command `npm ci`, start command `npm run db:deploy && npm start`.
- Set the environment variables in the platform dashboard.
- Set the health check path to `/health`.

### Updating a deployment

```bash
git pull
docker compose --env-file .env.production up --build -d   # new migrations apply on start
```

## Project structure

```text
prisma/
  schema.prisma          Database schema
  migrations/            SQL migrations (applied with npm run db:deploy)
  seed.js                Demo marketplace seed (reads data/catalog.json)
src/
  config/                Environment loading and checks, database client, Swagger, image rules
  controller/            Request handlers and business logic
  middleware/            Authentication, validation, uploads, error handling
  routes/                Endpoint definitions and Swagger annotations
  utils/                 Response helpers, audit log, stock helpers, ID checks
  validations/           Zod request schemas
test/                    End-to-end tests
server.js                Application entry point
Dockerfile               Production image
docker-compose.yml       API + PostgreSQL stack
docker-entrypoint.sh     Applies migrations, then starts the server
```

## Troubleshooting

| Problem | Fix |
| --- | --- |
| `[config] ERROR: DATABASE_URL is required` | Create `.env` from `.env.example`, or set the variable in your platform |
| `[config] ERROR: JWT_SECRET must be set...` | Production needs a real secret: `node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"` |
| `Can't reach database server` | Check that PostgreSQL is running and that host, port and credentials in `DATABASE_URL` are correct |
| Tables do not exist | Run `npm run db:deploy` |
| Uploads return `503` | Set the three `CLOUDINARY_*` variables and restart |
| Browser shows CORS errors | Add your frontend URL to `CORS_ORIGIN` |
| Port 3000 already in use | Stop the other process or set `PORT` |
