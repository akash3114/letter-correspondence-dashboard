# Tech Stack

| Layer | Technology |
|---|---|
| Framework | Next.js (App Router) with TypeScript |
| API | Next.js Route Handlers and Server Actions |
| Database | PostgreSQL |
| ORM | Prisma |
| Authentication | Better Auth 1.7.29: Microsoft Entra SSO (single tenant, certificate/PS256 in production) with local username/password Argon2id break-glass exceptions; database sessions |
| UI | Tailwind CSS and shadcn/ui |
| Data tables | TanStack Table |
| Charts | Recharts |
| Validation | Zod |
| Excel export | ExcelJS |
| Document storage | SharePoint/OneDrive mounted via rclone |
| Malware scanning | ClamAV |
| Deployment | Docker image (Docker Compose on a Linux VM or a cloud container host) |

## Application Architecture

- Use TypeScript across the application, with server-side authorization and validation.
- Store application data in PostgreSQL; use Prisma for schema access and migrations.
- Model matters, correspondence, permissions, workflow transitions, and audit events relationally.
- Enforce configured workflow transitions and data/action permissions on the server.
- Store monetary values as integer rupees and format them in crore for display.
- Store uploaded documents in the rclone-mounted SharePoint/OneDrive location; make files available only after malware scanning succeeds.
