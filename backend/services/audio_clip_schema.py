"""Clip contract used by interactive saves and immutable batch exports."""
from pydantic import BaseModel, ConfigDict, Field, model_validator


class RegionCut(BaseModel):
    model_config = ConfigDict(allow_inf_nan=False)
    id: str
    start: float
    end: float
    fade_in_ms: int = Field(default=100, ge=0)
    fade_out_ms: int = Field(default=100, ge=0)
    label: str | None = 'Silenced Region'
    cut_type: str = 'silence'
    deleted: bool = False


class AudioClip(BaseModel):
    model_config = ConfigDict(allow_inf_nan=False)
    id: str
    source_track_id: str
    start: float = Field(ge=0)
    source_start: float = Field(ge=0)
    duration: float = Field(gt=0)
    source_duration: float = Field(gt=0)
    fade_in_ms: int = Field(default=5, ge=0, le=10000)
    fade_out_ms: int = Field(default=5, ge=0, le=10000)
    source_cuts: list[RegionCut] = []

    @model_validator(mode='after')
    def source_bounds(self):
        if self.source_start + self.duration > self.source_duration + .001:
            raise ValueError('Clip extends past its source')
        return self
