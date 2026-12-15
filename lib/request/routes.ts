/**
 * The Admin's API route table: every route with its audience, and the handlers. The router
 * (router.ts) has already resolved the principal, applied the account fence and the audience,
 * and checked the origin of mutations before a handler runs. Every desk is on the game backend; the
 * routes live in the *-routes.ts files. Relative imports only, so the table loads under `node --test`.
 */
import type { Route } from "./router.ts";
import { roleRoutes } from "./role-routes.ts";
import { mediaRoutes } from "./media-routes.ts";
import { militaryRoutes } from "./military-routes.ts";
import { identifierRoutes } from "./identifier-routes.ts";
import { auditRoutes } from "./audit-routes.ts";
import { potdRoutes } from "./potd-routes.ts";
import { faqRoutes } from "./faq-routes.ts";
import { communityRoutes } from "./community-routes.ts";
import { forumRoutes } from "./forum-routes.ts";
import { storeRoutes } from "./store-routes.ts";
import { storePurchaseRoutes } from "./store-purchase-routes.ts";
import { marketplaceRoutes } from "./marketplace-routes.ts";
import { economyRoutes } from "./economy-routes.ts";
import { grantRoutes } from "./grants-routes.ts";
import { playerRoutes } from "./players-routes.ts";
import { contentSheetRoutes } from "./content-sheet-routes.ts";
import { documentRoutes } from "./documents-routes.ts";
import { airportRoutes } from "./airports-routes.ts";

/** Literal paths come before parameter paths that could match them. */
export const routes: Route[] = [
  ...roleRoutes,
  ...militaryRoutes,
  ...identifierRoutes,
  ...auditRoutes,
  ...potdRoutes,
  ...faqRoutes,
  ...communityRoutes,
  ...forumRoutes,
  ...mediaRoutes,
  ...storeRoutes,
  ...storePurchaseRoutes,
  ...marketplaceRoutes,
  ...economyRoutes,
  ...grantRoutes,
  ...playerRoutes,
  ...contentSheetRoutes,
  ...documentRoutes,
  ...airportRoutes,
];
