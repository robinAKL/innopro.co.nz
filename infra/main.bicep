// INNOPRO platform — subscription-scope entry point.
// Deploy:  az deployment sub create -l australiaeast -f infra/main.bicep -p infra/main.parameters.json -p pgAdminPassword=<from env>
// Preview: az deployment sub what-if  (same arguments)
targetScope = 'subscription'

@description('Region for all regional resources. Australia East: closest region with Azure OpenAI models.')
param location string = 'australiaeast'

param environmentName string = 'prod'
param resourceGroupName string = 'rg-innopro-${environmentName}'

@description('Object id of the person deploying; becomes PostgreSQL Entra admin and Key Vault secrets officer.')
param deployerObjectId string
param deployerPrincipalName string

@description('Public IPv4 allowed through the PostgreSQL firewall for administration (e.g. the deployer).')
param adminClientIp string = ''

param pgAdminLogin string = 'innoproadmin'
@secure()
param pgAdminPassword string

@description('Container image for the API. First deploy uses a public placeholder; then ACR build + update.')
param apiImage string = 'mcr.microsoft.com/k8se/quickstart:latest'
param apiTargetPort int = 80

@description('Existing registry shared with Superagent (one Basic registry instead of two). Only the innopro-api repository belongs to this project.')
param sharedAcrName string = 'sastagingacrvuk6xlqwo3ang'
param sharedAcrResourceGroup string = 'rg-superagent-staging'

param tags object = {
  project: 'innopro'
  environment: environmentName
  managedBy: 'bicep'
}

resource rg 'Microsoft.Resources/resourceGroups@2024-03-01' = {
  name: resourceGroupName
  location: location
  tags: tags
}

module platform 'modules/platform.bicep' = {
  name: 'innopro-platform'
  scope: rg
  params: {
    location: location
    tags: tags
    deployerObjectId: deployerObjectId
    deployerPrincipalName: deployerPrincipalName
    adminClientIp: adminClientIp
    pgAdminLogin: pgAdminLogin
    pgAdminPassword: pgAdminPassword
    apiImage: apiImage
    apiTargetPort: apiTargetPort
    sharedAcrName: sharedAcrName
    sharedAcrResourceGroup: sharedAcrResourceGroup
  }
}

output resourceGroup string = rg.name
output apiFqdn string = platform.outputs.apiFqdn
output apiName string = platform.outputs.apiName
output acrName string = platform.outputs.acrName
output acrLoginServer string = platform.outputs.acrLoginServer
output pgHost string = platform.outputs.pgHost
output pgDatabase string = platform.outputs.pgDatabase
output storageAccount string = platform.outputs.storageAccount
output keyVaultName string = platform.outputs.keyVaultName
output aiEndpoint string = platform.outputs.aiEndpoint
output aiAccountName string = platform.outputs.aiAccountName
