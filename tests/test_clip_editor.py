"""Real save/reopen/mixdown contracts for source-referenced Studio clips."""
import sys
from pathlib import Path

import numpy as np
import pytest
import soundfile as sf
from fastapi import FastAPI
from fastapi.testclient import TestClient

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'backend'))
from routes import audio_project
from services import audio_project_service as service
from services.clip_render import render_clips
from services.studio_export_jobs import ExportJobCreate, StudioExportManager


@pytest.fixture
def studio(tmp_path, monkeypatch):
    projects = tmp_path / 'projects'
    folder = projects / 'demo'
    folder.mkdir(parents=True)
    monkeypatch.setattr(service, 'PROJECTS_DIR', str(projects))
    monkeypatch.setattr(audio_project, 'PROJECTS_DIR', str(projects))
    tracks = []
    for name, value in [('voice', .2), ('music', .1)]:
        path = folder / f'{name}.wav'
        sf.write(path, np.full((4410, 2), value, dtype=np.float32), 44100, subtype='FLOAT')
        tracks.append({'id': name, 'name': name, 'file_path': str(path), 'audio_url': f'/projects/demo/{name}.wav',
                       'volume': 1, 'pan': 0, 'muted': False, 'solo': False, 'cuts': []})
    project = {'id': 'demo', 'name': 'Demo', 'duration': .1, 'tracks': tracks}
    service.save_project_json('demo', project)
    app = FastAPI()
    app.include_router(audio_project.router)
    with TestClient(app) as client:
        yield client, project, folder


def clip(**kwargs):
    return {'id': 'clip', 'source_track_id': 'voice', 'start': .02, 'source_start': .04,
            'source_duration': .1, 'duration': .04, 'fade_in_ms': 5, 'fade_out_ms': 5,
            'source_cuts': [], **kwargs}


def test_copy_between_tracks_saves_reopens_and_exports_muted_source(studio):
    client, project, folder = studio
    response = client.post('/api/project/demo/save-state', json={'tracks': [
        {**project['tracks'][0], 'muted': True},
        {**project['tracks'][1], 'clips': [clip()], 'volume': .5},
    ]})
    assert response.status_code == 200, response.text
    reopened = service.load_project_json('demo')
    assert reopened['tracks'][1]['clips'][0]['source_start'] == .04
    service.render_project_mixdown('demo', encode_aac=False)
    audio, rate = sf.read(folder / 'master_mixdown.wav')
    assert rate == 44100
    assert len(audio) == int(.06 * rate)
    assert np.all(audio[:882] == 0)
    assert audio[882, 0] == 0  # fade starts at zero
    assert audio[int(.03 * rate), 0] == pytest.approx(.1, abs=1 / 32768)
    assert audio[-1, 0] < .001


def test_undo_can_restore_full_source_and_empty_clips_stay_empty(studio):
    client, project, _ = studio
    assert client.post('/api/project/demo/save-state', json={'tracks': [
        {**project['tracks'][0], 'clips': []}, project['tracks'][1],
    ]}).status_code == 200
    assert service.load_project_json('demo')['tracks'][0]['clips'] == []
    assert client.post('/api/project/demo/save-state', json={'tracks': [
        {**project['tracks'][0], 'clips': None}, project['tracks'][1],
    ]}).status_code == 200
    assert 'clips' not in service.load_project_json('demo')['tracks'][0]


@pytest.mark.parametrize('change, status', [
    ({'source_track_id': 'outside-project'}, 400),
    ({'source_start': .09}, 422),
    ({'start': -1}, 422),
    ({'duration': 0}, 422),
    ({'fade_in_ms': -1}, 422),
])
def test_save_rejects_invalid_clip_contracts(studio, change, status):
    client, project, _ = studio
    response = client.post('/api/project/demo/save-state', json={'tracks': [
        {**project['tracks'][0], 'clips': [clip(**change)]}, project['tracks'][1],
    ]})
    assert response.status_code == status, response.text
    assert 'clips' not in service.load_project_json('demo')['tracks'][0]


def test_source_track_cannot_be_deleted_while_other_tracks_reference_it(studio):
    client, project, _ = studio
    response = client.post('/api/project/demo/save-state', json={'tracks': [
        project['tracks'][0], {**project['tracks'][1], 'clips': [clip()]},
    ]})
    assert response.status_code == 200
    assert client.delete('/api/project/demo/track/voice').status_code == 409
    assert Path(project['tracks'][0]['file_path']).exists()


def test_mixdown_keeps_source_silence_and_sums_overlapping_clips(studio):
    _, project, _ = studio
    silent = {'id': 's', 'start': .04, 'end': .05, 'fade_in_ms': 0, 'fade_out_ms': 0}
    first = clip(start=0, source_cuts=[silent], fade_in_ms=0, fade_out_ms=0)
    second = clip(id='second', start=.02, fade_in_ms=0, fade_out_ms=0)
    audio = render_clips({'clips': [first, second]}, project['tracks'])
    assert np.all(audio[:441] == 0)
    assert audio[600, 0] == pytest.approx(.2)
    assert audio[1000, 0] == pytest.approx(.4)


def test_batch_export_keeps_clip_snapshot_and_copies_its_source_dependencies(studio):
    client, project, folder = studio
    manager = StudioExportManager(folder / 'queue.json', folder.parent)
    spec = ExportJobCreate(project_id='demo', format='wav', tracks=[{
        'id': 'music', 'volume': .5, 'clips': [clip()], 'cuts': [],
    }])
    manager.prepare([spec])
    snapshot = manager.jobs[0]['snapshot']
    assert len(snapshot['tracks']) == 2
    assert snapshot['tracks'][0]['clips'][0]['source_start'] == .04
    assert snapshot['tracks'][1]['id'] == 'voice'
    assert snapshot['tracks'][1]['muted'] is True
    assert snapshot['tracks'][1]['clips'] == []
    # Subsequent live edits cannot mutate the prepared arrangement or source bytes.
    assert client.post('/api/project/demo/save-state', json={'tracks': [
        project['tracks'][0], {**project['tracks'][1], 'clips': []},
    ]}).status_code == 200
    sf.write(project['tracks'][0]['file_path'], np.zeros((4410, 2)), 44100)
    output = folder / 'export-check'
    service.render_project_mixdown('demo', project_data=snapshot, output_dir=str(output), encode_aac=False)
    audio, _ = sf.read(output / 'master_mixdown.wav')
    assert audio[int(.03 * 44100), 0] == pytest.approx(.1, abs=1 / 32768)


def test_empty_gap_track_retains_its_timeline_span_but_ripple_can_shorten_it(studio):
    _, project, _ = studio
    audio = render_clips({'clips': [], 'timeline_duration': .1}, project['tracks'])
    assert len(audio) == 4410
    assert np.all(audio == 0)
    audio = render_clips({'clips': [], 'timeline_duration': 0}, project['tracks'])
    assert len(audio) == 1
