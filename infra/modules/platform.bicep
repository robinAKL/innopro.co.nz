// INNOPRO platform resources (resource-group scope).
param location string
param tags object
param deployerObjectId string
param deployerPrincipalName string
param adminClientIp string
param pgAdminLogin string
@secure()
param pgAdminPassword string
param apiImage string
param apiTargetPort int

var suffix = take(uniqueString(resourceGroup().id), 6)
var names = {
  logs: 'log-innopro-${suffix}'
  acr: 'crinnopro${suffix}'
  acaEnv: 'cae-innopro-${suffix}'
  api: 'innopro-api'
  storage: 'stinnopro${suffix}'
  keyVault: 'kv-innopro-${suffix}'
  pg: 'pg-innopro-${suffix}'
  pgDb: 'innopro'
  ai: 'ai-innopro-${suffix}'
  aiProject: 'innopro-workspace'
}
var chatDeployment = 'gpt-5-mini'
var embedDeployment = 'text-embedding-3-small'

// Built-in role definition ids
var roles = {
  acrPull: '7f951dda-4ed3-4680-a7ca-43fe172d538d'
  blobDataContributor: 'ba92f5b4-2d11-453d-a403-e96b0029c9fe'
  kvSecretsUser: '4633458b-17de-408a-b874-0445c86b69e6'
  kvSecretsOfficer: 'b86a8fe4-44ce-4948-aee5-eccb2c155cd7'
  cogServicesUser: 'a97b65f3-24c7-4388-baec-2e87135dc908'
  cogOpenAIUser: '5e0bd9bd-7b93-4f28-af87-19fc36ad61bd'
}

// ---------------------------------------------------------------- observability
resource logs 'Microsoft.OperationalInsights/workspaces@2023-09-01' = {
  name: names.logs
  location: location
  tags: tags
  properties: {
    sku: { name: 'PerGB2018' }
    retentionInDays: 30
    workspaceCapping: { dailyQuotaGb: json('0.5') }   // cost guard
  }
}

// ---------------------------------------------------------------- container registry + apps
resource acr 'Microsoft.ContainerRegistry/registries@2023-07-01' = {
  name: names.acr
  location: location
  tags: tags
  sku: { name: 'Basic' }
  properties: { adminUserEnabled: false }
}

resource acaEnv 'Microsoft.App/managedEnvironments@2024-03-01' = {
  name: names.acaEnv
  location: location
  tags: tags
  properties: {
    appLogsConfiguration: {
      destination: 'log-analytics'
      logAnalyticsConfiguration: {
        customerId: logs.properties.customerId
        sharedKey: logs.listKeys().primarySharedKey
      }
    }
  }
}

resource api 'Microsoft.App/containerApps@2024-03-01' = {
  name: names.api
  location: location
  tags: tags
  identity: { type: 'SystemAssigned' }
  properties: {
    managedEnvironmentId: acaEnv.id
    configuration: {
      activeRevisionsMode: 'Single'
      ingress: {
        external: true
        targetPort: apiTargetPort
        transport: 'auto'
        allowInsecure: false
        corsPolicy: {
          allowedOrigins: [ 'https://innopro.co.nz', 'https://www.innopro.co.nz' ]
          allowedMethods: [ 'GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS' ]
          allowedHeaders: [ 'authorization', 'content-type' ]
          maxAge: 600
        }
      }
    }
    template: {
      containers: [
        {
          name: 'api'
          image: apiImage
          resources: { cpu: json('0.25'), memory: '0.5Gi' }
          env: [
            { name: 'PG_HOST', value: pg.properties.fullyQualifiedDomainName }
            { name: 'PG_DATABASE', value: names.pgDb }
            { name: 'STORAGE_ACCOUNT', value: storage.name }
            { name: 'KEY_VAULT_URI', value: kv.properties.vaultUri }
            { name: 'AI_ENDPOINT', value: ai.properties.endpoint }
            { name: 'AI_CHAT_DEPLOYMENT', value: chatDeployment }
            { name: 'AI_EMBED_DEPLOYMENT', value: embedDeployment }
            { name: 'ALLOWED_ORIGIN', value: 'https://innopro.co.nz' }
          ]
        }
      ]
      scale: { minReplicas: 1, maxReplicas: 2 }   // one warm replica: scale-to-zero made every first visit a cold start
    }
  }
}

// ---------------------------------------------------------------- storage (private)
resource storage 'Microsoft.Storage/storageAccounts@2023-05-01' = {
  name: names.storage
  location: location
  tags: tags
  kind: 'StorageV2'
  sku: { name: 'Standard_LRS' }
  properties: {
    allowBlobPublicAccess: false
    allowSharedKeyAccess: false          // Entra-only data access
    minimumTlsVersion: 'TLS1_2'
    supportsHttpsTrafficOnly: true
    accessTier: 'Hot'
  }
}

resource blobSvc 'Microsoft.Storage/storageAccounts/blobServices@2023-05-01' = {
  parent: storage
  name: 'default'
  properties: {
    deleteRetentionPolicy: { enabled: true, days: 14 }
    containerDeleteRetentionPolicy: { enabled: true, days: 14 }
  }
}

resource containers 'Microsoft.Storage/storageAccounts/blobServices/containers@2023-05-01' = [for c in [ 'knowledge-sources', 'receipts', 'derived' ]: {
  parent: blobSvc
  name: c
  properties: { publicAccess: 'None' }
}]

// ---------------------------------------------------------------- key vault
resource kv 'Microsoft.KeyVault/vaults@2023-07-01' = {
  name: names.keyVault
  location: location
  tags: tags
  properties: {
    tenantId: subscription().tenantId
    sku: { family: 'A', name: 'standard' }
    enableRbacAuthorization: true
    enableSoftDelete: true
    softDeleteRetentionInDays: 7
    publicNetworkAccess: 'Enabled'
  }
}

resource pgSecret 'Microsoft.KeyVault/vaults/secrets@2023-07-01' = {
  parent: kv
  name: 'pg-admin-password'
  properties: { value: pgAdminPassword, contentType: 'PostgreSQL admin password for ${pgAdminLogin}' }
}

// ---------------------------------------------------------------- postgresql + pgvector
resource pg 'Microsoft.DBforPostgreSQL/flexibleServers@2024-08-01' = {
  name: names.pg
  location: location
  tags: tags
  sku: { name: 'Standard_B1ms', tier: 'Burstable' }
  properties: {
    version: '16'
    administratorLogin: pgAdminLogin
    administratorLoginPassword: pgAdminPassword
    storage: { storageSizeGB: 32, autoGrow: 'Enabled' }
    backup: { backupRetentionDays: 7, geoRedundantBackup: 'Disabled' }
    highAvailability: { mode: 'Disabled' }
    network: { publicNetworkAccess: 'Enabled' }
    authConfig: { activeDirectoryAuth: 'Enabled', passwordAuth: 'Enabled', tenantId: subscription().tenantId }
  }
}

resource pgExtensions 'Microsoft.DBforPostgreSQL/flexibleServers/configurations@2024-08-01' = {
  parent: pg
  name: 'azure.extensions'
  properties: { value: 'VECTOR,PG_TRGM,PGCRYPTO', source: 'user-override' }
}

resource pgDb 'Microsoft.DBforPostgreSQL/flexibleServers/databases@2024-08-01' = {
  parent: pg
  name: names.pgDb
  properties: { charset: 'UTF8', collation: 'en_US.utf8' }
  dependsOn: [ pgExtensions ]
}

resource pgFwAzure 'Microsoft.DBforPostgreSQL/flexibleServers/firewallRules@2024-08-01' = {
  parent: pg
  name: 'AllowAzureServices'
  properties: { startIpAddress: '0.0.0.0', endIpAddress: '0.0.0.0' }
  dependsOn: [ pgDb ]
}

resource pgFwAdmin 'Microsoft.DBforPostgreSQL/flexibleServers/firewallRules@2024-08-01' = if (!empty(adminClientIp)) {
  parent: pg
  name: 'AdminClient'
  properties: { startIpAddress: adminClientIp, endIpAddress: adminClientIp }
  dependsOn: [ pgFwAzure ]
}

resource pgEntraAdmin 'Microsoft.DBforPostgreSQL/flexibleServers/administrators@2024-08-01' = {
  parent: pg
  name: deployerObjectId
  properties: { principalType: 'User', principalName: deployerPrincipalName, tenantId: subscription().tenantId }
  dependsOn: [ pgFwAzure, pgFwAdmin ]
}

// ---------------------------------------------------------------- AI Foundry (AI Services account + project)
resource ai 'Microsoft.CognitiveServices/accounts@2025-06-01' = {
  name: names.ai
  location: location
  tags: tags
  kind: 'AIServices'
  sku: { name: 'S0' }
  identity: { type: 'SystemAssigned' }
  properties: {
    customSubDomainName: names.ai
    publicNetworkAccess: 'Enabled'
    disableLocalAuth: true               // Entra-only, no API keys
    allowProjectManagement: true
  }
}

resource aiProject 'Microsoft.CognitiveServices/accounts/projects@2025-06-01' = {
  parent: ai
  name: names.aiProject
  location: location
  identity: { type: 'SystemAssigned' }
  properties: {
    displayName: 'INNOPRO workspace'
    description: 'Expense extraction, knowledge extraction and Q&A for the INNOPRO workspace.'
  }
}

resource chat 'Microsoft.CognitiveServices/accounts/deployments@2025-06-01' = {
  parent: ai
  name: chatDeployment
  sku: { name: 'GlobalStandard', capacity: 30 }
  properties: { model: { format: 'OpenAI', name: 'gpt-5-mini', version: '2025-08-07' } }
  dependsOn: [ aiProject ]
}

resource embed 'Microsoft.CognitiveServices/accounts/deployments@2025-06-01' = {
  parent: ai
  name: embedDeployment
  sku: { name: 'Standard', capacity: 50 }
  properties: { model: { format: 'OpenAI', name: 'text-embedding-3-small', version: '1' } }
  dependsOn: [ chat ]
}

// ---------------------------------------------------------------- role assignments (least privilege)
resource apiAcrPull 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  scope: acr
  name: guid(acr.id, api.id, roles.acrPull)
  properties: { principalId: api.identity.principalId, principalType: 'ServicePrincipal', roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', roles.acrPull) }
}

resource apiBlob 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  scope: storage
  name: guid(storage.id, api.id, roles.blobDataContributor)
  properties: { principalId: api.identity.principalId, principalType: 'ServicePrincipal', roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', roles.blobDataContributor) }
}

resource apiKv 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  scope: kv
  name: guid(kv.id, api.id, roles.kvSecretsUser)
  properties: { principalId: api.identity.principalId, principalType: 'ServicePrincipal', roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', roles.kvSecretsUser) }
}

resource apiAi 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  scope: ai
  name: guid(ai.id, api.id, roles.cogServicesUser)
  properties: { principalId: api.identity.principalId, principalType: 'ServicePrincipal', roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', roles.cogServicesUser) }
}

resource apiAiOpenAI 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  scope: ai
  name: guid(ai.id, api.id, roles.cogOpenAIUser)
  properties: { principalId: api.identity.principalId, principalType: 'ServicePrincipal', roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', roles.cogOpenAIUser) }
}

resource deployerKv 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  scope: kv
  name: guid(kv.id, deployerObjectId, roles.kvSecretsOfficer)
  properties: { principalId: deployerObjectId, principalType: 'User', roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', roles.kvSecretsOfficer) }
}

resource deployerBlob 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  scope: storage
  name: guid(storage.id, deployerObjectId, roles.blobDataContributor)
  properties: { principalId: deployerObjectId, principalType: 'User', roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', roles.blobDataContributor) }
}

resource deployerAi 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  scope: ai
  name: guid(ai.id, deployerObjectId, roles.cogOpenAIUser)
  properties: { principalId: deployerObjectId, principalType: 'User', roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', roles.cogOpenAIUser) }
}

// ---------------------------------------------------------------- outputs (no secrets)
output apiFqdn string = api.properties.configuration.ingress.fqdn
output apiName string = api.name
output acrName string = acr.name
output acrLoginServer string = acr.properties.loginServer
output pgHost string = pg.properties.fullyQualifiedDomainName
output pgDatabase string = names.pgDb
output storageAccount string = storage.name
output keyVaultName string = kv.name
output aiEndpoint string = ai.properties.endpoint
output aiAccountName string = ai.name
