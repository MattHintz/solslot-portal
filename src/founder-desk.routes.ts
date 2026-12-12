import type { Routes } from '@angular/router';

// The Desk renders its own sections. The server redirects to index.html#approvals.
// An unmatched startup URL makes Angular clear the fragment and any review query.
export const founderDeskRoutes: Routes = [
  { path: 'index.html', pathMatch: 'full', children: [] },
];
