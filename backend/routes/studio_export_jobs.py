from fastapi import APIRouter
from pydantic import BaseModel, Field
from services.studio_export_jobs import ExportJobCreate, get_manager

router = APIRouter(prefix="/api/studio-export-jobs", tags=["studio_exports"])

class CreateJobsRequest(BaseModel):
    jobs: list[ExportJobCreate] = Field(min_length=1, max_length=50)

@router.get("")
def list_jobs():
    return {"jobs": get_manager().list_jobs()}

@router.post("")
def prepare_jobs(request: CreateJobsRequest):
    return {"jobs": get_manager().prepare(request.jobs)}

@router.post("/start")
def start_jobs():
    return {"jobs": get_manager().start()}

@router.post("/cancel-all")
def cancel_all_jobs():
    return {"jobs": get_manager().cancel()}

@router.post("/{job_id}/cancel")
def cancel_job(job_id: str):
    return get_manager().cancel(job_id)
