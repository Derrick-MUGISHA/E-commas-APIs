'use strict';

const swaggerJsdoc = require('swagger-jsdoc');

const options = {
  definition: {
    openapi: '3.0.0',
    info: {
      title: 'Ecomus Professional E-Commerce API',
      version: '2.0.0',
      description: `
Marketplace REST API (Express, Prisma, PostgreSQL).

- **Browse freely**: products, shops, categories and reviews need no login.
- **Accounts**: register as a customer with just an email and password, or as a seller with a shop name. Verify the email with the 6-digit code, then log in. Sessions use httpOnly cookies, so Swagger "Try it out" works right after login.
- **Buying**: add to cart (or buy now), then pay with a dummy card in the same request. Stock is reserved at purchase and released if the order is cancelled or never paid.
- **Sellers** manage their own shop and products; **admins** manage everything, including users.
      `,
      contact: { name: 'Ecomus Dev Team' },
    },
    servers: [
      // Relative URL works on localhost and on any deployed host
      { url: process.env.API_BASE_URL || '/', description: process.env.API_BASE_URL ? 'Configured server' : 'Current host' },
    ],
    components: {
      securitySchemes: {
        CookieAuth: {
          type: 'apiKey',
          in: 'cookie',
          name: 'access_token',
          description: 'Set automatically by login / register / refresh',
        },
        RefreshCookie: {
          type: 'apiKey',
          in: 'cookie',
          name: 'refresh_token',
          description: 'Set automatically by login / register / refresh',
        },
      },
      schemas: {
        // --- Auth ---
        RegisterRequest: {
          type: 'object',
          required: ['email', 'password'],
          properties: {
            email: { type: 'string', format: 'email', example: 'user@example.com' },
            password: { type: 'string', minLength: 8, example: 'secret123' },
            role: { type: 'string', enum: ['USER', 'SELLER'], default: 'USER' },
            shopName: { type: 'string', description: 'Required when role is SELLER: the shop is created with the account' },
            shopDescription: { type: 'string' },
          },
        },
        ShopRequest: {
          type: 'object',
          required: ['name'],
          properties: {
            name: { type: 'string', example: 'Kigali Crafts' },
            description: { type: 'string' },
            logo: { type: 'string', format: 'uri' },
          },
        },
        ShippingAddress: {
          type: 'object',
          required: ['fullName', 'phone', 'line1', 'city', 'country'],
          properties: {
            fullName: { type: 'string', example: 'Jane Doe' },
            phone: { type: 'string', example: '+250 788 000 000' },
            line1: { type: 'string', example: 'KG 7 Ave 12' },
            line2: { type: 'string' },
            city: { type: 'string', example: 'Kigali' },
            state: { type: 'string' },
            postalCode: { type: 'string' },
            country: { type: 'string', example: 'Rwanda' },
          },
        },
        Card: {
          type: 'object',
          required: ['number', 'expMonth', 'expYear', 'cvc'],
          description: 'Dummy card. Use 4242 4242 4242 4242 to succeed, 4000 0000 0000 0002 to be declined.',
          properties: {
            number: { type: 'string', example: '4242 4242 4242 4242' },
            expMonth: { type: 'integer', example: 12 },
            expYear: { type: 'integer', example: 2030 },
            cvc: { type: 'string', example: '123' },
            holderName: { type: 'string', example: 'Jane Doe' },
          },
        },
        LoginRequest: {
          type: 'object',
          required: ['email', 'password'],
          properties: {
            email: { type: 'string', format: 'email', example: 'admin@admin.com' },
            password: { type: 'string', example: 'admin123' },
          },
        },
        MessageResponse: {
          type: 'object',
          properties: {
            success: { type: 'boolean', example: true },
            message: { type: 'string' },
            data: { type: 'object' },
          },
        },
        // --- Product ---
        ProductCreateRequest: {
          type: 'object',
          required: ['name', 'categoryId', 'price', 'stock'],
          properties: {
            name: { type: 'string', example: 'Sony Wireless Headphones' },
            description: { type: 'string', example: 'High quality noise-canceling' },
            categoryId: { type: 'string', example: '3f1c2a9e-8b4d-4c1e-9a7f-2d6b5e8c1a01' },
            brand: { type: 'string', example: 'Sony' },
            price: { type: 'number', example: 299.99 },
            stock: { type: 'integer', example: 15 },
            variants: { type: 'array', items: { $ref: '#/components/schemas/Variant' } },
            images: {
              type: 'array',
              minItems: 4,
              maxItems: 10,
              description: 'Optional at creation (upload later), but if sent must contain at least 4 views',
              items: { $ref: '#/components/schemas/File' },
            },
            thumbnail: { type: 'string', description: 'Optional; derived from the first image when omitted' }
          },
        },
        ProductUpdateRequest: {
          type: 'object',
          properties: {
            name: { type: 'string' },
            description: { type: 'string' },
            categoryId: { type: 'string' },
            brand: { type: 'string' },
            price: { type: 'number' },
            stock: { type: 'integer' },
          },
        },
        Product: {
          type: 'object',
          properties: {
            id: { type: 'string' },
            name: { type: 'string' },
            description: { type: 'string' },
            categoryId: { type: 'string' },
            category: { type: 'object', properties: { name: { type: 'string' } } },
            shop: { type: 'object', nullable: true, description: 'Selling shop (null = sold by the platform)', properties: { id: { type: 'string' }, name: { type: 'string' }, slug: { type: 'string' } } },
            brand: { type: 'string' },
            price: { type: 'number' },
            stock: { type: 'integer' },
            orderCount: { type: 'integer' },
            variants: { type: 'array', items: { $ref: '#/components/schemas/Variant' } },
            images: { type: 'array', items: { $ref: '#/components/schemas/File' } },
            thumbnail: { type: 'string', description: 'Square preview URL (derived from the first image if not set)' },
            imageCount: { type: 'integer', example: 5 },
            galleryComplete: { type: 'boolean', description: 'true when the product has at least 4 image views' },
            createdAt: { type: 'string', format: 'date-time' },
          },
        },
        // --- Category ---
        CategoryRequest: {
          type: 'object',
          required: ['name'],
          properties: {
            name: { type: 'string', example: 'Electronics' },
            description: { type: 'string', example: 'Gadgets, appliances, and more' },
          },
        },
        // --- Variant & File ---
        Variant: {
          type: 'object',
          properties: {
            id: { type: 'string' },
            color: { type: 'string' },
            size: { type: 'string' },
            sku: { type: 'string' },
            price: { type: 'number' },
            stock: { type: 'integer' },
          },
        },
        File: {
          type: 'object',
          required: ['url'],
          properties: {
            url: { type: 'string', example: 'https://res.cloudinary.com/demo/image/upload/sample.jpg' },
            view: { type: 'string', enum: ['FRONT', 'BACK', 'LEFT', 'RIGHT', 'TOP', 'BOTTOM', 'DETAIL', 'LIFESTYLE', 'OTHER'] },
            format: { type: 'string', enum: ['PNG', 'JPG', 'JPEG', 'WEBP', 'GIF', 'SVG'] },
            size: { type: 'integer' },
            publicId: { type: 'string' },
          },
        },
        PaginatedResponse: {
          type: 'object',
          properties: {
            success: { type: 'boolean', example: true },
            data: { type: 'array', items: { type: 'object' } },
            pagination: {
              type: 'object',
              properties: {
                page: { type: 'integer' },
                limit: { type: 'integer' },
                total: { type: 'integer' },
                pages: { type: 'integer' },
                hasNextPage: { type: 'boolean' },
                hasPrevPage: { type: 'boolean' },
              },
            },
          },
        },
      },
    },
    tags: [
      { name: 'Auth', description: 'Register, verify email, log in, sessions and passwords' },
      { name: 'Products', description: 'Open catalogue: browse, search and filter (no login)' },
      { name: 'Categories', description: 'Product categories (managed by admins)' },
      { name: 'Shops', description: 'Seller storefronts' },
      { name: 'Cart', description: 'Shopping cart' },
      { name: 'Orders', description: 'Purchase with payment, order history, fulfilment' },
      { name: 'Comments', description: 'Reviews, ratings, reactions and replies' },
      { name: 'Product Management', description: 'Create and edit products (admin, or seller for their own shop)' },
      { name: 'Users (Admin)', description: 'User management' },
    ],
  },
  apis: ['./src/routes/*.js'],
};

module.exports = swaggerJsdoc(options);