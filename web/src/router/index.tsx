import { lazy, Suspense } from 'react';
import { createHashRouter, Navigate, Outlet, ScrollRestoration, type RouteObject } from 'react-router';
import { ConnectPage } from '../connection/ConnectPage';
import { RouteErrorPage } from '../shell/ErrorPage';
import { Shell } from '../shell/Shell';
import { TooltipProvider } from '../ui';
import { NEW_SEGMENT, pathFor } from './paths';
import { CredentialRoute, EditorRoute, ListRoute, NotFound } from './routeElements';
import { keyFirstEntry, noteEntry, numberTypedEntries } from './typedAddress';

// The UI kit showcase and the schema form playground, in development builds only (the imports are
// dropped from production bundles).
const Gallery = import.meta.env.DEV ? lazy(() => import('../ui/Gallery')) : null;
const Playground = import.meta.env.DEV ? lazy(() => import('../schema-form/Playground')) : null;

const routes: RouteObject[] = [
  {
    path: '/',
    // On a phone the window scrolls (shell.css): a new page starts at its top, and Back returns to where the
    // last one was. Elsewhere the shell's main area scrolls, and the window never does.
    element: (
      <>
        <Outlet />
        <ScrollRestoration />
      </>
    ),
    errorElement: <RouteErrorPage />,
    children: [
      { path: 'connect', element: <ConnectPage /> },
      ...(Gallery
        ? [
            {
              path: '__kit',
              element: (
                <TooltipProvider>
                  <Suspense fallback={null}>
                    <Gallery />
                  </Suspense>
                </TooltipProvider>
              ),
            },
          ]
        : []),
      ...(Playground
        ? [
            {
              path: '__schema',
              element: (
                <TooltipProvider>
                  <Suspense fallback={null}>
                    <Playground />
                  </Suspense>
                </TooltipProvider>
              ),
            },
          ]
        : []),
      {
        element: <Shell />,
        children: [
          {
            // Errors inside a page render in the shell's main area; the sidebar and header stay.
            errorElement: <RouteErrorPage />,
            children: [
              { index: true, element: <Navigate to={pathFor('routes')} replace /> },
              { path: ':kind', element: <ListRoute /> },
              { path: `:kind/${NEW_SEGMENT}`, element: <EditorRoute creating /> },
              { path: ':kind/:id', element: <EditorRoute /> },
              { path: `consumers/:username/credentials/${NEW_SEGMENT}`, element: <CredentialRoute creating /> },
              { path: 'consumers/:username/credentials/:id', element: <CredentialRoute /> },
              { path: '*', element: <NotFound /> },
            ],
          },
        ],
      },
    ],
  },
];

/**
 * The app's hash router: #/connect, #/:kind (with ?q= and f.<filter>= for the list's search), #/:kind/~new, #/:kind/:id,
 * #/consumers/:username/credentials/~new|:id, and #/__kit and #/__schema in development.
 */
export function createAppRouter() {
  keyFirstEntry();
  numberTypedEntries();
  const router = createHashRouter(routes);
  noteEntry();
  router.subscribe(noteEntry);
  return router;
}
