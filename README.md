# INNOPRO website

Static marketing site for innopro.co.nz: Home, Services, About and Contact. It uses the vector INNOPRO mark and the black, champagne and gold palette.

There is no backend. The team workspace (`/admin`), its API and the Azure resources behind it were removed.

## Preview

Serve the `web` directory from any static server. The public page is `/`.

## Behavior

- The pages position INNOPRO around workflow discovery, custom business systems, AI automation and integrations. See [the positioning rationale](docs/service-positioning.md).
- The contact form validates in the browser and sends nothing: no enquiry leaves the page.

## Deploy

Publish the contents of `web` to any static host. No build step, environment variables or secrets are needed.
