import React from "react";
import { CreateProjectModal } from "./CreateProjectModal";
import { SeparationPassModal } from "./SeparationPassModal";
import { ImportTrackModal } from "./ImportTrackModal";
import { ExportPreviewModal } from "./ExportPreviewModal";
import { BatchExportModal } from "./BatchExportModal";

export const StudioModals = ({
  showBatchExports,
  setShowBatchExports,
  isActive,
  activeProject,
  projects,
  showCreateModal,
  setShowCreateModal,
  newProjName,
  setNewProjName,
  newProjFile,
  setNewProjFile,
  libraryFiles,
  selectedLibPath,
  setSelectedLibPath,
  createDuration,
  setCreateDuration,
  handleCreateProject,
  loading,
  showPassModal,
  setShowPassModal,
  passName,
  setPassName,
  passModel,
  setPassModel,
  passRoformerModel,
  setPassRoformerModel,
  passTigerTarget,
  setPassTigerTarget,
  passTigerOverlap,
  setPassTigerOverlap,
  passDemucsStems,
  setPassDemucsStems,
  passSpleeterStems,
  setPassSpleeterStems,
  handleRunPass,
  passRunning,
  showImportModal,
  setShowImportModal,
  importFile,
  setImportFile,
  importTrackName,
  setImportTrackName,
  handleImportTrack,
  showExportPreviewModal,
  setShowExportPreviewModal,
  exportPreviewData,
}) => {
  return (
    <>
      <BatchExportModal
        show={showBatchExports && isActive}
        onClose={() => setShowBatchExports(false)}
        activeProject={activeProject}
        projects={projects}
      />
      <CreateProjectModal
        show={showCreateModal}
        onClose={() => setShowCreateModal(false)}
        newProjName={newProjName}
        setNewProjName={setNewProjName}
        newProjFile={newProjFile}
        setNewProjFile={setNewProjFile}
        libraryFiles={libraryFiles}
        selectedLibPath={selectedLibPath}
        setSelectedLibPath={setSelectedLibPath}
        createDuration={createDuration}
        setCreateDuration={setCreateDuration}
        handleCreateProject={handleCreateProject}
        loading={loading}
      />

      <SeparationPassModal
        show={showPassModal}
        onClose={() => setShowPassModal(false)}
        passName={passName}
        setPassName={setPassName}
        passModel={passModel}
        setPassModel={setPassModel}
        passRoformerModel={passRoformerModel}
        setPassRoformerModel={setPassRoformerModel}
        passTigerTarget={passTigerTarget}
        setPassTigerTarget={setPassTigerTarget}
        passTigerOverlap={passTigerOverlap}
        setPassTigerOverlap={setPassTigerOverlap}
        passDemucsStems={passDemucsStems}
        setPassDemucsStems={setPassDemucsStems}
        passSpleeterStems={passSpleeterStems}
        setPassSpleeterStems={setPassSpleeterStems}
        handleRunPass={handleRunPass}
        passRunning={passRunning}
      />

      <ImportTrackModal
        show={showImportModal}
        onClose={() => setShowImportModal(false)}
        importFile={importFile}
        setImportFile={setImportFile}
        importTrackName={importTrackName}
        setImportTrackName={setImportTrackName}
        handleImportTrack={handleImportTrack}
        loading={loading}
      />

      <ExportPreviewModal
        show={showExportPreviewModal}
        onClose={() => setShowExportPreviewModal(false)}
        data={exportPreviewData}
      />
    </>
  );
};
