# INNOPRO Azure cost inventory (6 November 2026)

## Scope and confidence

Read-only inventory of the deployed production resources in `rg-innopro-prod`, Australia East. Prices below are public Microsoft Retail Prices API list prices in USD, not the subscription's bill. The subscription's Cost Management query returned HTTP 429. `az consumption usage list` returned 21 product rows, but every row had an empty cost, quantity, date, and invoice ID. Actual invoiced/current spend therefore could not be verified from this session; use Cost Management + Billing for the actual amount and billing currency.

Live resource settings were checked with Azure CLI on 2026-11-06. These estimates use 730 hours/month and exclude taxes, billing discounts, foreign exchange, and usage not stated.

## Estimated recurring base

| Service | Live configuration | Public rate and monthly estimate | Main variable costs |
| --- | --- | --- | --- |
| Azure Database for PostgreSQL Flexible Server | Australia East; Burstable `Standard_B1ms`; Ready; 32 GB `Premium_LRS` P4 storage; auto-grow enabled; 7-day backup; geo backup off | B1MS is $0.026/hour: $18.98 at 730 h. The matching storage meter is $0.138/GB-month: $4.42 for 32 GB. **About $23.40/month**. Backup storage up to 100% of provisioned storage is included; excess backup is billable. | Backup above 32 GB, storage auto-grow, and any SKU/usage change. |
| Azure Container Registry | Basic; Australia East | Basic registry unit $0.1666/day: **about $5.07/month**. Basic includes 10 GB of image storage. | Storage above 10 GB and network egress. |
| Azure Container Apps | Consumption; API replica resources 0.25 vCPU/0.5 GiB; live minReplicas=1, maxReplicas=2 | Idle rates are $0.000004 per vCPU-second and $0.000004 per GiB-second. At 730 h, one continuously idle replica is $7.88 before subscription grants, or **about $5.72** if the full monthly grants remain: 180,000 vCPU-s and 360,000 GiB-s. Active requests use the higher active CPU rate. | Active replica time and any second replica. Idle estimate is not a hard cap. |

With the API replica idle for the whole month, the PostgreSQL + ACR + ACA baseline is **about $34.19–$36.35 USD/month**. The lower number assumes the subscription's ACA monthly free grants are unused; the higher number assumes they're already consumed elsewhere. This excludes variable service use below and any applicable billing agreement discounts or taxes. Azure pricing pages convert amounts from USD and actual billed currency may differ.

An always-active 0.25 vCPU / 0.5 GiB replica would cost about $20.03/month after unused ACA grants, or $27.59 if the grants were already used, giving a full-active illustrative baseline of **about $48.50–$56.06/month** including PostgreSQL + ACR. The admin client polls `/api/expenses/version` every 10 seconds while open, so the idle-only estimate may understate a logged-in month; the actual active/idle split needs to be read from Container Apps metrics and billing.

## Usage-metered services

| Service | Rate / cost driver | Configured guardrail or note |
| --- | --- | --- |
| Log Analytics / Azure Monitor | Analytics ingestion in Australia East: $3.34/GB after the first 5 GB/month per billing account. | Workspace is PerGB2018, 30-day retention, daily ingestion quota 0.5 GB. If the full 0.5 GB/day were ingested for 30 days, that is at most 15 GB: up to $33.40 after a fully available 5 GB grant, or $50.10 if the grant is already consumed elsewhere. Actual ingestion is unknown. |
| Blob Storage | Standard LRS Hot: $0.02/GB-month for the first tier, plus read/write/list operations and outbound network. | Current stored capacity and transaction counts were not available. Blob soft-delete retention is 14 days. |
| Key Vault | Standard operations: $0.03 per 10,000 operations. | No separate vault capacity/month charge identified; actual operation count is unknown. `az keyvault show` reports Standard, but the incomplete Consumption usage feed contains one undated `Key Vault - Premium` product row with no quantity or cost. Treat it as a billing-label discrepancy to reconcile, not evidence of a Premium SKU charge. |
| Azure OpenAI / Microsoft Foundry | GPT-5 mini Global Standard: $0.25 per 1M input tokens, $2 per 1M output tokens, $0.025 per 1M cached input. Example: 1M input + 0.1M output ≈ $0.45. `text-embedding-3-small` regional: $0.000022 per 1K tokens ($0.022 per 1M). | The live deployments use GlobalStandard/Standard pay-per-token SKUs, not provisioned throughput units; no fixed PTU-hour commitment is configured. Actual token volume is unknown. |

Container Apps' first 180,000 vCPU-seconds, 360,000 GiB-seconds, and two million requests are free per subscription/month. The one-replica estimate assumes those grants are available to this workload; other Container Apps usage in the subscription may consume them first. The active-rate illustration assumes all 730 hours are active; it is a ceiling scenario, not an expected bill. Storage auto-grow can increase PostgreSQL's storage line and cannot be inferred from current used capacity alone.

## Resources with no separate recurring base identified

- The Container Apps managed environment and its managed certificates do not have a separate fixed line in this Consumption-plan estimate; the app's allocated compute and logs are the cost drivers.
- The current Azure resource list has no Static Web App. The website/admin pages are served by the Container App, so no Static Web Apps plan is included.
- Entra authentication uses the existing tenant. Any Microsoft 365 / Exchange licensing is an external business subscription and is outside this Azure-resource estimate.

## How to get the actual bill

In Azure Portal, open **Cost Management + Billing → Cost analysis**, select the subscription and `rg-innopro-prod` scope, choose the last complete month, group first by **Service name** and then by **Resource**, and export detailed usage/invoice lines. Check the account currency and reconcile the Key Vault meter/SKU label. Also inspect usage metrics for Log Analytics ingestion, Blob capacity/transactions, OpenAI token counts, and Container Apps active/idle replica time. The CLI queries in this review did not provide usable billed amounts.

## Sources

- [Microsoft Retail Prices API – PostgreSQL, Australia East](https://prices.azure.com/api/retail/prices?%24filter=serviceName%20eq%20%27Azure%20Database%20for%20PostgreSQL%27%20and%20armRegionName%20eq%20%27australiaeast%27)
- [Microsoft Retail Prices API – Container Apps, Australia East](https://prices.azure.com/api/retail/prices?%24filter=serviceName%20eq%20%27Azure%20Container%20Apps%27%20and%20armRegionName%20eq%20%27australiaeast%27)
- [Microsoft Retail Prices API – Container Registry, Australia East](https://prices.azure.com/api/retail/prices?%24filter=serviceName%20eq%20%27Container%20Registry%27%20and%20armRegionName%20eq%20%27australiaeast%27)
- [Microsoft Retail Prices API – Log Analytics, Australia East](https://prices.azure.com/api/retail/prices?%24filter=serviceName%20eq%20%27Log%20Analytics%27%20and%20armRegionName%20eq%20%27australiaeast%27)
- [Microsoft Retail Prices API – Blob Storage, Australia East](https://prices.azure.com/api/retail/prices?%24filter=serviceName%20eq%20%27Storage%27%20and%20armRegionName%20eq%20%27australiaeast%27)
- [Microsoft Retail Prices API – Key Vault, Australia East](https://prices.azure.com/api/retail/prices?%24filter=serviceName%20eq%20%27Key%20Vault%27%20and%20armRegionName%20eq%20%27australiaeast%27)
- [Microsoft Retail Prices API – GPT-5 family, Australia East](https://prices.azure.com/api/retail/prices?%24filter=productName%20eq%20%27Azure%20OpenAI%20GPT5%27%20and%20armRegionName%20eq%20%27australiaeast%27)
- [Microsoft Retail Prices API – Azure OpenAI, Australia East](https://prices.azure.com/api/retail/prices?%24filter=productName%20eq%20%27Azure%20OpenAI%27%20and%20armRegionName%20eq%20%27australiaeast%27)
- [Container Apps billing and free grants](https://learn.microsoft.com/en-us/azure/container-apps/billing)
- [Container Registry included tier storage](https://azure.microsoft.com/en-au/pricing/details/container-registry/)
- [Azure Monitor pricing and free ingestion](https://azure.microsoft.com/en-us/pricing/details/monitor/)
- [PostgreSQL Flexible Server backup allowance](https://learn.microsoft.com/en-au/azure/postgresql/flexible-server/concepts-backup-restore)
- [OpenAI deployment types and billing](https://learn.microsoft.com/en-us/azure/ai-services/openai/how-to/deployment-types)

## PostgreSQL cost options for low query volume (6 November 2026 follow-up)

The live server (`pg-innopro-3aenup`) is already at Azure Database for PostgreSQL Flexible Server's minimum compute size, Burstable `Standard_B1ms` (1 vCore, 2 GiB), and minimum 32 GiB Premium SSD storage. Running fewer queries does not reduce these provisioned hourly and disk charges. The rate estimates above remain about $18.98/month for compute plus $4.42/month for storage, or $23.40/month, before any backup overage. Storage auto-grow is enabled; if it grows, it cannot be shrunk in place. 32 GiB is the minimum even on a newly created server; if auto-grow has expanded the disk, reaching the 32 GiB floor again would require a new server and dump/restore migration.

Stopping the server immediately stops compute billing. The theoretical maximum compute saving is about $18.98 per 730-hour month if it is kept stopped except for the brief weekly restart/re-stop needed to work around Azure's seven-day auto-start; storage ($4.42/month) and any backup storage above the included 32 GiB remain payable. A 12-hour-per-day stop schedule would save about $9.49/month in compute, assuming a 730-hour month. While stopped, the database and dependent /admin knowledge-base, expenses, and API features are unavailable. A stopped server automatically starts after seven days; no new backups are made while stopped, while existing retained backups remain and excess backup storage may still be billed. This is therefore unsuitable for the always-available production workbench; keep the minimum server running unless planned downtime is acceptable.

The Burstable tier is intended for low or variable CPU use, but Microsoft cautions it is not recommended for production workloads because CPU credit exhaustion can restrict CPU and cause severe performance degradation or transient failures. The smallest Azure SKU is thus the lowest-cost always-on option, but it is not a guarantee of production performance. Monitor CPU Credits Remaining and application latency; if credits frequently deplete, move up a size/tier. Azure's public prices are estimates, not the subscription invoice; actual billed amounts were unavailable in the T-58 Cost Management/Consumption queries.

Sources: [Compute options and Burstable guidance](https://learn.microsoft.com/en-us/azure/postgresql/compute-storage/concepts-compute); [minimum 32 GiB and storage shrink limitation](https://learn.microsoft.com/en-us/azure/postgresql/scale/how-to-scale-storage-size); [stop compute and seven-day restart](https://learn.microsoft.com/en-us/azure/postgresql/configure-maintain/how-to-stop-server); [backup charges while stopped](https://learn.microsoft.com/en-au/azure/postgresql/backup-restore/concepts-backup-restore); [Flexible Server pricing](https://azure.microsoft.com/en-us/pricing/details/postgresql/flexible-server/).
