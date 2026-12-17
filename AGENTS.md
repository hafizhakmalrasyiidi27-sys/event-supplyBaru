# EVENT SUPPLY — DEVELOPMENT GUIDELINES

## 1. Project Overview

Event Supply is a university event procurement marketplace developed by Group 5 for ITS DG234507.

The platform consists of:
- Student Marketplace
- Vendor Center
- Admin Center

## 2. Technology Stack

- Frontend: React + Vite
- Backend: Node.js + Express
- Module system: ES Modules (.mjs)
- Database: SQLite using node:sqlite
- Communication: REST API
- Authentication: Opaque Bearer Token
- Authorization: RBAC
- Version control: Git and GitHub

Do not replace the existing technology stack without approval.

## 3. Team Ownership

| Member | Responsibility |
|---|---|
| Arqam | Backend, API, authentication, business logic, integration |
| Dapa | Database schema, seed data, SQL queries |
| Caca | React foundation, shared authentication, API client, marketplace |
| Sophy | Admin Center and Vendor Center |
| Stipen | Business requirements, QA, testing, UAT |

Respect ownership boundaries.
Do not duplicate other developers' work.
Do not modify another developer's component without coordination.

## 4. Git Branching Strategy

- main: Stable release
- develop: Integration branch
- feature/backend-foundation: Arqam
- feature/database: Dapa
- feature/marketplace: Caca
- feature/dashboards: Sophy

Inspect the active branch before making changes.
Do not automatically switch branches, commit, push, merge, or deploy without approval.

## 5. Existing Backend Foundation

Preserve the following existing files and functionality:

- backend/server.mjs
- backend/database.mjs
- backend/package.json
- GET /
- GET /api/health

The existing SQLite connection uses:
- DatabaseSync from node:sqlite
- Foreign key enforcement
- WAL journal mode
- Busy timeout configuration

Reuse the existing database connection.
Do not create a competing database architecture.

The complete database schema is owned by Dapa.

## 6. Authentication Contract

Use database-backed opaque Bearer Tokens.
Do not introduce JWT without approval.

User roles:
- ADMIN
- VENDOR
- STUDENT

Authentication endpoints:
- POST /api/auth/register
- POST /api/auth/login
- POST /api/auth/logout
- GET /api/auth/me

Login response fields:
- data.token
- data.user.id
- data.user.name
- data.user.email
- data.user.role

GET /api/auth/me returns the authenticated user object under data.

Map database user_id to API id.
Map database nama to API name.

Use cryptographically secure random tokens.
Store only token hashes in the sessions table.
Enforce expiration, revocation, account status, and LOGIN purpose.
RESET tokens must not grant authenticated API access.

ADMIN accounts must not be created through public registration.

Use HTTP 401 for missing or invalid authentication.
Use HTTP 403 for insufficient permissions.

Frontend authentication must be shared between Marketplace, Admin Center, and Vendor Center.

LocalStorage is permitted only for the fictional-data prototype.
Production authentication requires a separate security review.

## 7. Mandatory Security Rules

### Secrets

- Never hardcode credentials or secrets.
- Use environment variables for secrets.
- Maintain .gitignore and .env.example.
- Never expose real environment values.
- Never request actual secrets in chat.
- Never include secrets in source code, reports, examples, or logs.
- Report suspected leaks without reproducing secret values.
- Notify the project owner to revoke or rotate exposed credentials.

### Frontend Security

- Never expose secrets through VITE_, NEXT_PUBLIC_, or REACT_APP_ variables.
- Secret-bearing external API calls must run server-side.
- Never expose private infrastructure or webhook URLs.
- If Supabase is introduced, enable RLS and keep service-role credentials server-side.

### Data Privacy

- Use fictional seed, mock, and test data.
- Never include real personal information.
- Never log raw tokens, passwords, or private user data.
- Never return password_hash or token_hash in API responses.

### Backend Security

- Validate all untrusted input.
- Apply context-appropriate sanitization and output encoding.
- Use parameterized SQL queries.
- Never store plaintext passwords.
- Enforce authentication and RBAC server-side.
- Validate resource ownership.
- Never trust role claims provided by frontend input.
- Do not disable authentication, authorization, RLS, or CORS as a workaround.
- Follow least-privilege principles.

## 8. Coding Guidelines

- Use .mjs for backend modules.
- Prefer small, reusable functions.
- Separate routes, controllers, services, middleware, and repositories.
- Follow the existing repository structure.
- Preserve working functionality.
- Avoid unnecessary dependencies.
- Do not install dependencies without approval.
- Avoid unnecessary refactoring.
- Do not invent database columns or API contracts.

When documentation conflicts, report the discrepancy before implementing changes.

## 9. Development Workflow

For every development task:

1. Inspect the existing repository.
2. Identify affected files and dependencies.
3. Explain the implementation plan.
4. Implement only the approved scope.
5. Run relevant tests.
6. Review security and Git changes.
7. Report actual results and remaining blockers.
8. Stop before starting another development phase.

Develop incrementally.
Do not implement the entire application in one task.

## 10. Testing Requirements

Test relevant scenarios:
- Successful requests
- Invalid inputs
- Missing authentication
- Insufficient permissions
- Resource ownership violations
- Database constraints
- Business rule violations
- Unexpected errors

Use isolated test data.
Do not modify or delete operational database records during testing.
Never fabricate test results.

## 11. Pre-Commit Security Checklist

Before every commit, verify:

- No hardcoded secrets
- Correct .gitignore rules
- Safe .env.example
- No sensitive public environment variables
- No real personal data
- No sensitive logs
- No unintended tracked credential files
- Parameterized SQL queries
- Appropriate authentication and authorization
- Relevant tests passed
- Changes remain within assigned ownership

Do not approve unchecked items automatically.

## 12. Required Agent Report

After completing a task, provide:

- Work completed
- Files created or modified
- Explanation of each modification
- Important commands and functions
- Actual testing results
- Security findings
- Git diff summary without sensitive values
- Remaining blockers
- Recommended next step

Use simple Indonesian for explanations.

Do not proceed to the next development task without Arqam's approval.