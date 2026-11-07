# INNOPRO website and workspace prototype

Static first-pass website and an `/admin` workspace UI for local review. The public site uses the vector INNOPRO mark and black, champagne and gold palette. The private workspace uses clearly marked demo data.

## Preview

Serve the `web` directory from a local static server. The public page is `/`; the workspace is `/admin/`.

## Current behavior

- Public pages include Home, Services, About and Contact (with a non-submitting form UI), and position INNOPRO around workflow discovery, custom business systems, AI automation and integrations.
- The current positioning is business workflow discovery and implementation: custom systems, AI workflows and integrations. See [the positioning rationale](docs/service-positioning.md) for how previous work informed the copy and why FDE is treated as a delivery approach rather than the public category.
- The workspace supports a client-side role preview for IT Director and Finance Director, expense drafts with optional local receipt selection, finance review, and sample payment-status actions. A user can submit only their own draft; a Finance user cannot approve their own reimbursement.
- Email, Blob storage, PostgreSQL, pgvector, identity roles and bank payments are not connected. No emails are fetched or sent, no files leave the browser, and demo approval/payment actions do not change a real record or transfer money.
- The `/admin` route is configured for authenticated access when hosted by Azure Static Web Apps. The local role selector is a visual preview only and is not authorization.

## Production integration plan

See [the backend architecture and phased implementation plan](docs/admin-architecture-plan.md) for the proposed frontend/backend stack, real expense upload/extraction and human review, structured knowledge ingestion, security boundaries, Azure hosting comparison and cost controls.

1. Invite only approved INNOPRO staff to the Static Web Apps `innopro_staff` role for `/admin`; do not use `authenticated` as the staff allow-list because the preconfigured Entra provider accepts any Microsoft account. Create the single-tenant SPA/API registrations and server-checked `ITDirector` and `FinanceDirector` roles in INNOPRO's new, separate company Entra tenant, not Kiwi Knowledge Hub's tenant. The SPA obtains API tokens with MSAL.js; the API validates the token and enforces data roles. Keep the marketing site public. Check each selected Azure service/model's region before deployment; Foundry/Azure OpenAI model availability may require Australia East even when Functions can run in New Zealand North. See [the detailed auth and deployment plan](docs/admin-architecture-plan.md).
2. Add Azure Functions as the API boundary. Use Microsoft Graph delegated access for the company mailbox only after tenant consent and mailbox verification.
3. Store original company files and optional receipt uploads in private Azure Blob containers. Use managed identity, narrow container permissions and short-lived upload/download links.
4. Use PostgreSQL Flexible Server with `pgvector` for application records and knowledge chunks. A Function can process Blob events, split files, create embeddings and persist chunks; AI answers should cite source documents.
5. Record expense status changes in an audit log. Permit finance approval only for a different person from the submitter. Treat `Paid` as a recorded status until a separately authorized payment-provider integration exists.
6. Add retention, backup, tax/GST, privacy and access policies before storing live company or reimbursement data.

Do not place credentials, connection strings, mailbox tokens or payment details in this repository. No Azure resources, DNS records or public deployments were created for this prototype.
