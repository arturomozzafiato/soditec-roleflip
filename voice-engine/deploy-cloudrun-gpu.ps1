# Deploy your trained Bilingual Custom Voice Model to Google Cloud Run Serverless GPU (scale-to-zero!)
# Run inside `voice-engine/` after uploading weights to `r2://roleflip-media/voice-model/` (or placing them in `voice-engine/weights/`)

param(
  [string]$ProjectId = "roleflip-a4e00",
  [string]$Region = "asia-southeast1",
  [string]$ServiceName = "roleflip-voice",
  [string]$ApiKey = ""
)

$Image = "asia-southeast1-docker.pkg.dev/$ProjectId/cloud-run-source-deploy/$ServiceName`:latest"

Write-Host "1. Building GPU container on Google Cloud Build..."
gcloud builds submit --project $ProjectId --tag $Image .

Write-Host "2. Deploying Serverless GPU service ($ServiceName) with min-instances=0 ($0 when idle)..."
gcloud run deploy $ServiceName `
  --project $ProjectId `
  --region $Region `
  --image $Image `
  --platform managed `
  --allow-unauthenticated `
  --gpu 1 `
  --gpu-type nvidia-l4 `
  --no-gpu-zonal-redundancy `
  --cpu 4 `
  --memory 16Gi `
  --min-instances 0 `
  --max-instances 3 `
  --concurrency 4 `
  --timeout 300 `
  --set-env-vars "R2_MODEL_BASE_URL=https://media.trinhnhatminh.id.vn/voice-model,CUSTOM_TTS_API_KEY=$ApiKey"
