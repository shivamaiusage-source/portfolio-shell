import { Routes } from '@angular/router';
import { TOOLS } from './tool-registry';

// Each live tool becomes its own lazy chunk, so pdf-lib etc. are only
// downloaded when that tool is opened. Planned tools fall through to the hub.
export const TOOLS_ROUTES: Routes = [
  {
    path: '',
    loadComponent: () => import('./tools-shell.component').then(m => m.ToolsShellComponent),
    children: [
      {
        path: '',
        loadComponent: () => import('./pages/hub.component').then(m => m.ToolsHubComponent),
      },
      ...TOOLS.filter(t => t.status === 'live' && t.load).map(t => ({
        path: t.id,
        loadComponent: t.load!,
      })),
      { path: '**', redirectTo: '' },
    ],
  },
];
