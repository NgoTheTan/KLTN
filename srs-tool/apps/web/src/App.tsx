import { Suspense, lazy } from 'react';
import { Routes, Route, Navigate } from 'react-router-dom';
import { AuthProvider } from './auth/AuthProvider';
import { WorkspaceSkeleton } from './components/Skeleton';
import { I18nProvider } from './i18n/I18nProvider';

const ProjectsPage = lazy(() =>
  import('./pages/ProjectsPage').then((m) => ({ default: m.ProjectsPage })),
);
const ProjectDetailPage = lazy(() =>
  import('./pages/ProjectDetailPage').then((m) => ({ default: m.ProjectDetailPage })),
);
const RequirementsPage = lazy(() =>
  import('./pages/RequirementsPage').then((m) => ({ default: m.RequirementsPage })),
);
const ArchitecturePage = lazy(() =>
  import('./pages/ArchitecturePage').then((m) => ({ default: m.ArchitecturePage })),
);
const DiagramEditorPage = lazy(() =>
  import('./pages/DiagramEditorPage').then((m) => ({ default: m.DiagramEditorPage })),
);

export function App() {
  return (
    <I18nProvider>
      <AuthProvider>
        <Suspense
          fallback={
            <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6">
              <WorkspaceSkeleton />
            </div>
          }
        >
          <Routes>
            <Route path="/" element={<Navigate to="/projects" replace />} />
            <Route path="/projects" element={<ProjectsPage />} />
            <Route path="/projects/:id" element={<ProjectDetailPage />} />
            <Route path="/projects/:id/requirements" element={<RequirementsPage />} />
            <Route path="/projects/:id/architecture" element={<ArchitecturePage />} />
            <Route path="/projects/:id/diagrams/:diagramId" element={<ArchitecturePage />} />
            <Route path="/diagrams/:diagramId" element={<DiagramEditorPage />} />
          </Routes>
        </Suspense>
      </AuthProvider>
    </I18nProvider>
  );
}
