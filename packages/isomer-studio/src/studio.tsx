/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  EuiCallOut,
  euiCanAnimate,
  EuiProvider,
  EuiSkipLink,
  EuiThemeProvider,
  useEuiTheme,
} from '@elastic/eui';
import type { PrimitiveNode } from '@elastic/isomer-sdk';
import { css, Global } from '@emotion/react';

import { AppHost } from './apps/app_host';
import { useAccent } from './chrome/accent';
import { activeAppPage } from './chrome/app_pages';
import type { ColorModePreference } from './chrome/color_mode';
import { useColorMode } from './chrome/color_mode';
import { ConfigProblems } from './chrome/config_problems';
import { DEV_NAV_SELECTION, DEV_TINT } from './chrome/dev_tint';
import { StudioHeader } from './chrome/header';
import { NAV_WIDTH, StudioNav } from './chrome/nav';
import type {
  StudioLocation,
  StudioMode,
  StudioRoute,
  StudioRouter,
} from './chrome/route';
import {
  formatLocation,
  GALLERY,
  isAppRoute,
  isComposeRoute,
  isHomeRoute,
  isPrimitiveRoute,
  isViewRoute,
  useStudioRoute,
} from './chrome/route';
import { ShellBackdrop } from './chrome/shell_background';
import type { StudioApp } from './config';
import { ComposeView } from './dev/compose_view';
import { DevView } from './dev/dev_view';
import { HomeView } from './home/home_view';
import { createShim } from './model/compile_jsx';
import { composeExample, composeOf } from './model/compose_example';
import type { RuntimeDocs } from './model/describe_runtime';
import { describeRuntime } from './model/describe_runtime';
import { usableFeatured } from './model/featured';
import { DocsView } from './reference/docs_view';
import { GalleryView } from './reference/gallery_view';
import type { StudioContextValue, StudioTheme } from './studio_context';
import { StudioContextProvider, useStudio } from './studio_context';
import { reactContextOf } from './surfaces/adopt_stylesheet';
import {
  usePrependedStylesheets,
  useStylesheetFiles,
} from './surfaces/stylesheet_files';
import type { IsomerStudioProps } from './types';
import { ViewPage } from './views/view_page';

const darkWrapper = {
  css: css`
    display: contents;
  `,
};

const NO_TINT = {};

const MAIN_ID = 'isomer-studio-main';

/** Touch targets of at least 44px for the controls EUI draws smaller. */
const touchTargets = css`
  @media (pointer: coarse) {
    .euiButton,
    .euiButtonEmpty,
    .euiButtonIcon,
    .euiButtonGroupButton,
    .euiListGroupItem__button {
      min-block-size: 44px;
    }
    .euiButtonIcon {
      min-inline-size: 44px;
    }
  }
`;

const NO_APPS: readonly StudioApp[] = [];

/** The nav mode, a key that changes with the page, and the document title's parts for a location. */
const pageOf = ({
  location,
  route,
  app,
  primitiveLabel,
  views,
}: {
  location: StudioLocation;
  route: StudioRoute;
  app: StudioApp | undefined;
  primitiveLabel: string | undefined;
  views: RuntimeDocs['views'];
}): {
  mode: StudioMode | undefined;
  key: string;
  title: readonly (string | undefined)[];
} => {
  if (isHomeRoute(location)) {
    return { mode: undefined, key: 'home', title: [] };
  }
  if (isViewRoute(location)) {
    const { view } = location;
    return {
      mode: undefined,
      key: `view:${view}`,
      title: [views.find(({ id }) => id === view)?.title ?? view, 'Views'],
    };
  }
  if (isComposeRoute(location)) {
    return { mode: 'dev', key: 'compose', title: ['Composition'] };
  }
  if (app && isAppRoute(location)) {
    const appPage = activeAppPage(app.pages ?? [], location.path);
    return {
      mode: undefined,
      key: `app:${app.id}/${appPage?.path ?? ''}`,
      title: [appPage?.title, app.title],
    };
  }
  const { mode, page } = route;
  return {
    mode,
    key: `${mode}:${page}`,
    title: [
      page === GALLERY ? 'Gallery' : primitiveLabel,
      mode === 'dev' ? 'Workbench' : 'Reference',
    ],
  };
};

const fill = css`
  height: 100%;
`;

const compactNavQuery = () =>
  typeof window === 'undefined'
    ? undefined
    : window.matchMedia(`(max-width: ${NAV_WIDTH.compactAt}px)`);

const phoneNavQuery = () =>
  typeof window === 'undefined'
    ? undefined
    : window.matchMedia(`(max-width: ${NAV_WIDTH.phoneAt}px)`);

const Layout = ({
  title = 'Isomer Studio',
  router,
  configProblems = [],
  colorMode,
  onColorModeChange,
}: {
  title?: string | undefined;
  router: StudioRouter;
  configProblems?: readonly string[] | undefined;
  colorMode: ColorModePreference;
  onColorModeChange: (colorMode: ColorModePreference) => void;
}) => {
  const {
    location,
    route,
    devRoute,
    composeParams,
    navigate,
    openApp,
    openView,
    goHome,
    openComposer,
    replaceComposer,
  } = router;
  const { euiTheme } = useEuiTheme();
  const {
    apps,
    docs: { primitives, views },
  } = useStudio();
  const home = isHomeRoute(location);
  const app = isAppRoute(location)
    ? apps.find(({ id }) => id === location.app)
    : undefined;
  const view = isViewRoute(location) ? location.view : undefined;
  const { page } = route;
  const composing = isComposeRoute(location);
  const primitiveLabel = primitives.find(({ type }) => type === page)?.label;
  const {
    mode,
    key: pageKey,
    title: pageTitle,
  } = pageOf({ location, route, app, primitiveLabel, views });
  const look = mode ?? 'docs';
  const accent = useAccent(look);
  const [isCompactNav, setCompactNav] = useState(
    () => compactNavQuery()?.matches ?? false
  );
  const [isNavOpen, setNavOpen] = useState(() => !isCompactNav);
  const [isPhone, setPhone] = useState(() => phoneNavQuery()?.matches ?? false);
  const navToggle = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const query = phoneNavQuery();
    if (!query) {
      return;
    }
    const update = () => setPhone(query.matches);
    update();
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);

  useEffect(() => {
    const query = compactNavQuery();
    if (!query) {
      return;
    }
    const update = () => {
      setCompactNav(query.matches);
      setNavOpen(!query.matches);
    };
    update();
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);

  const shell = css`
    height: 100vh;
    display: flex;
    flex-direction: column;
    overflow: hidden;
    position: relative;
    isolation: isolate;
    color: ${euiTheme.colors.textParagraph};
  `;
  const body = css`
    flex: 1;
    min-height: 0;
    display: grid;
    position: relative;
    grid-template-columns: ${
        isPhone
          ? 0
          : isCompactNav
            ? NAV_WIDTH.closed
            : isNavOpen
              ? NAV_WIDTH.open
              : NAV_WIDTH.closed
      }px minmax(0, 1fr);
    ${euiCanAnimate} {
      transition: grid-template-columns ${euiTheme.animation.normal}
        ${euiTheme.animation.resistance};
    }
  `;
  const panel = css`
    min-height: 0;
    margin: 0 ${euiTheme.size.m} ${euiTheme.size.m};
    /* Contain absolute descendants (EUI screen-reader text) so they cannot overflow the shell. */
    position: relative;
    overflow: auto;
    border-radius: ${euiTheme.border.radius.frame};
    background: ${euiTheme.colors.backgroundBasePlain};
    &:focus {
      outline: none;
    }
  `;
  const main = css`
    grid-column: 2;
    margin-left: 0;
  `;

  const closeOnPhone = useCallback(() => {
    if (isPhone) {
      setNavOpen(false);
    }
  }, [isPhone]);

  // Back and Forward change the page without going through the nav.
  const address = formatLocation(location);
  useEffect(() => closeOnPhone(), [address, closeOnPhone]);

  const documentTitle = [...pageTitle, title].filter(Boolean).join(' · ');
  useEffect(() => {
    document.title = documentTitle;
  }, [documentTitle]);

  const shownPage = useRef(pageKey);
  const focusPending = useRef(false);
  const coveredByNav = isPhone && isNavOpen;
  useEffect(() => {
    if (shownPage.current !== pageKey) {
      shownPage.current = pageKey;
      focusPending.current = true;
    }
    // Waits for the phone nav to close, which would otherwise hand focus back to its menu button.
    if (focusPending.current && !coveredByNav) {
      focusPending.current = false;
      const panel = document.getElementById(MAIN_ID);
      // `EuiSkipLink` drops the destination's `tabindex` when focus leaves it.
      panel?.setAttribute('tabindex', '-1');
      panel?.focus({ preventScroll: true });
    }
  }, [pageKey, coveredByNav]);

  const onSelectPrimitive = useCallback(
    (type: string) => navigate({ page: type, example: 0 }),
    [navigate]
  );

  if (home) {
    return (
      <main
        id={MAIN_ID}
        tabIndex={-1}
        css={css`
          &:focus {
            outline: none;
          }
          height: 100vh;
          overflow: auto;
          color: ${euiTheme.colors.textParagraph};
          background: ${euiTheme.colors.backgroundBasePlain};
        `}>
        <ConfigProblems problems={configProblems} />
        <HomeView
          {...{
            title,
            onSelectPrimitive,
            colorMode,
            onColorModeChange,
            composeParams,
          }}
          missing={isHomeRoute(location) ? location.missing : undefined}
        />
      </main>
    );
  }

  return (
    <div css={shell}>
      <EuiSkipLink
        destinationId={MAIN_ID}
        onClick={closeOnPhone}
        overrideLinkBehavior
        position="fixed">
        Skip to content
      </EuiSkipLink>
      <ShellBackdrop {...{ look }} />
      <EuiThemeProvider colorMode="dark" wrapperProps={darkWrapper}>
        <StudioHeader
          {...{
            title,
            mode,
            appTitle: app?.title,
            colorMode,
            onColorModeChange,
            onSelectPrimitive,
          }}
          onModeChange={(next) => navigate({ mode: next })}
          onHome={goHome}
          phoneNav={
            isPhone
              ? {
                  isOpen: isNavOpen,
                  onToggle: () => setNavOpen((open) => !open),
                  toggleRef: navToggle,
                }
              : undefined
          }
        />
      </EuiThemeProvider>
      <div css={body}>
        <EuiThemeProvider
          colorMode="dark"
          modify={look === 'dev' ? DEV_NAV_SELECTION : NO_TINT}
          wrapperProps={darkWrapper}>
          <StudioNav
            {...{ page, view }}
            app={app?.id}
            isComposing={composing}
            // Reopens the draft the composer last wrote, so the URL keeps sharing it.
            onCompose={() => {
              openComposer(composeParams);
              closeOnPhone();
            }}
            appPath={isAppRoute(location) ? location.path : undefined}
            isOpen={isNavOpen}
            isCompact={isCompactNav}
            {...{ isPhone }}
            toggleRef={navToggle}
            onToggle={() => setNavOpen((open) => !open)}
            onClose={() => setNavOpen(false)}
            onSelect={(next) => {
              navigate(
                next === GALLERY
                  ? { mode: 'docs', page: GALLERY }
                  : { page: next, example: 0 }
              );
              closeOnPhone();
            }}
            onSelectApp={(id, path) => {
              openApp(id, path);
              closeOnPhone();
            }}
            onSelectView={(id) => {
              openView(id);
              closeOnPhone();
            }}
          />
        </EuiThemeProvider>
        <main id={MAIN_ID} tabIndex={-1} css={[panel, main]}>
          <ConfigProblems problems={configProblems} />
          {isPrimitiveRoute(location) && location.missing !== undefined ? (
            <EuiCallOut
              announceOnMount
              color="warning"
              iconType="warning"
              size="s"
              css={css`
                margin: ${euiTheme.size.m};
              `}
              title={
                <>
                  No primitive at <code>{location.missing}</code>. Showing{' '}
                  {primitiveLabel ?? 'the first primitive'} instead.
                </>
              }
            />
          ) : null}
          {app && isAppRoute(location) ? (
            <AppHost key={app.id} path={location.path} {...{ app, openApp }} />
          ) : null}
          {view !== undefined ? <ViewPage key={view} id={view} /> : null}
          {!primitives.length ? null : (
            <>
              {composeParams ? (
                <div hidden={!composing} css={fill}>
                  <ComposeView
                    params={composeParams}
                    stacked={isCompactNav}
                    {...{ openComposer, replaceComposer }}
                  />
                </div>
              ) : null}
              {devRoute ? (
                <div hidden={mode !== 'dev' || composing} css={fill}>
                  <DevView
                    route={devRoute}
                    stacked={isCompactNav}
                    {...{ navigate, openComposer }}
                  />
                </div>
              ) : null}
              {mode !== 'docs' ? null : page === GALLERY ? (
                <GalleryView group={route.group} />
              ) : (
                <DocsView {...{ route, navigate, accent }} />
              )}
            </>
          )}
        </main>
      </div>
    </div>
  );
};

const Studio = ({
  title,
  runtime,
  apps = NO_APPS,
  featured,
  createReactContext: configReactContext,
  stylesheet,
  stylesheetFiles,
  compose: configCompose,
  previewExample,
  transformJsx,
  rasterizePng,
  renderPdf,
  postSlack,
  configProblems: givenProblems,
  theme,
  colorMode,
  onColorModeChange,
}: IsomerStudioProps & {
  theme: StudioTheme;
  colorMode: ColorModePreference;
  onColorModeChange: (colorMode: ColorModePreference) => void;
}) => {
  const docs = useMemo(() => describeRuntime(runtime), [runtime]);
  const featuredTypes = useMemo(() => usableFeatured(featured), [featured]);
  const shim = useMemo(() => createShim(runtime.primitives), [runtime]);
  const schemaFor = useCallback(
    (type: string) =>
      runtime.primitives.find((definition) => definition.type === type)?.schema,
    [runtime]
  );
  const appIds = useMemo(() => apps.map(({ id }) => id), [apps]);
  const viewIds = useMemo(() => docs.views.map(({ id }) => id), [docs]);
  const router = useStudioRoute(docs, appIds, viewIds);
  const composeNodes = useMemo(
    () => composeOf({ compose: configCompose, previewExample }),
    [configCompose, previewExample]
  );
  const compose = useCallback(
    (nodes: readonly PrimitiveNode[]) =>
      composeExample(composeNodes, nodes, theme),
    [composeNodes, theme]
  );
  const createReactContext = useMemo(
    () =>
      reactContextOf(
        { createReactContext: configReactContext, stylesheet },
        runtime.surfaces.react.createLiveRenderContext
      ),
    [configReactContext, stylesheet, runtime]
  );
  const { css: stylesheetFileCss, problems: stylesheetProblems } =
    useStylesheetFiles(stylesheetFiles, theme);
  // Popovers such as chart tooltips portal to the page, outside any preview's shadow root.
  usePrependedStylesheets(document, stylesheetFileCss);
  const configProblems = useMemo(
    () => [...(givenProblems ?? []), ...stylesheetProblems],
    [givenProblems, stylesheetProblems]
  );

  const value = useMemo(
    (): StudioContextValue => ({
      runtime,
      apps,
      featured: featuredTypes,
      docs,
      shim,
      schemaFor,
      theme,
      compose,
      createReactContext,
      stylesheetFileCss,
      transformJsx,
      rasterizePng,
      renderPdf,
      postSlack,
    }),
    [
      runtime,
      apps,
      featuredTypes,
      docs,
      shim,
      schemaFor,
      theme,
      compose,
      createReactContext,
      stylesheetFileCss,
      transformJsx,
      rasterizePng,
      renderPdf,
      postSlack,
    ]
  );

  const { location } = router;
  const tinted =
    isComposeRoute(location) ||
    (!isAppRoute(location) &&
      !isHomeRoute(location) &&
      !isViewRoute(location) &&
      router.route.mode === 'dev');

  return (
    <StudioContextProvider {...{ value }}>
      <EuiThemeProvider
        modify={tinted ? DEV_TINT : NO_TINT}
        wrapperProps={darkWrapper}>
        <Global styles={touchTargets} />
        <Layout
          {...{ title, router, configProblems, colorMode, onColorModeChange }}
        />
      </EuiThemeProvider>
    </StudioContextProvider>
  );
};

/** A home, dev and docs shell for an Isomer runtime, built only from what the runtime reports. */
export const IsomerStudio = (props: IsomerStudioProps) => {
  const {
    preference: colorMode,
    theme,
    setPreference: onColorModeChange,
  } = useColorMode();

  return (
    <EuiProvider colorMode={theme}>
      <Studio {...props} {...{ theme, colorMode, onColorModeChange }} />
    </EuiProvider>
  );
};
