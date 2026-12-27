# Deploy your trained Bilingual Custom Voice Model to Google Cloud Run Serverless GPU (scale-to-zero!)
# Run inside `voice-engine/` after uploading weights to `r2://roleflip-media/voice-model/` (or placing them in `voice-engine/weights/`)

param(
  [string]$ProjectId = "roleflip-a4e00",
  [string]$Region = "asia-southeast1",
  [string]$ServiceName = "roleflip-voice",
  [string]$ApiKeySecret = "CUSTOM_TTS_API_KEY",
  [int]$MaxInstances = 10,
  [int]$Concurrency = 1,
  [switch]$KeepWarm
)

$Image = "$Region-docker.pkg.dev/$ProjectId/cloud-run-source-deploy/$ServiceName`:latest"
$MinInstances = if ($KeepWarm) { "1" } else { "0" }

Write-Host "1. Building GPU container on Google Cloud Build..."
gcloud builds submit --project $ProjectId --tag $Image .
if ($LASTEXITCODE -ne 0) { throw "GPU image build failed." }

Write-Host "2. Deploying Serverless GPU service ($ServiceName) with min-instances=$MinInstances..."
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
  --min-instances $MinInstances `
  --max-instances $MaxInstances `
  --concurrency $Concurrency `
  --timeout 300 `
  --set-env-vars "R2_MODEL_BASE_URL=https://media.trinhnhatminh.id.vn/voice-model,R2_PUBLIC_BASE_URL=https://media.trinhnhatminh.id.vn,DEFAULT_FEIN_VOICE_ID=linh,VOICE_BASE_ANCHOR_IDS=linh" `
  --update-secrets "CUSTOM_TTS_API_KEY=${ApiKeySecret}:latest,COURSE_GPU_API_KEY=${ApiKeySecret}:latest"
if ($LASTEXITCODE -ne 0) { throw "GPU service deployment failed." }
