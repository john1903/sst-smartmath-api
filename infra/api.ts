import { adminPool, adminPoolClient } from "./authAdmin";
import { userPool, userPoolClient } from "./authUser";
import {
  answersTable,
  bucket,
  categoriesTable,
  exerciseAnswerFilterIndexTable,
  exercisesTable,
  filesTable,
  requirementsTable,
  usersTable,
} from "./storage";

const region = aws.getRegionOutput().name;

const webOrigin = process.env.SM_WEB_URL?.replace(/\/+$/, "");
if ($app.stage === "production" && !webOrigin) {
  throw new Error(
    "SM_WEB_URL must be set when deploying stage 'production' — without it, " +
      "CORS allowOrigins is empty and the web panel loses all API access.",
  );
}

export const api = new sst.aws.ApiGatewayV2("Api", {
  cors: {
    allowOrigins: [
      ...($app.stage === "production" ? [] : ["http://localhost:5173"]),
      ...(webOrigin ? [webOrigin] : []),
    ],
  },
});

const adminAuthorizer = api.addAuthorizer({
  name: "adminCognito",
  jwt: {
    issuer: $interpolate`https://cognito-idp.${region}.amazonaws.com/${adminPool.id}`,
    audiences: [adminPoolClient.id],
  },
});

const userAuthorizer = api.addAuthorizer({
  name: "userCognito",
  jwt: {
    issuer: $interpolate`https://cognito-idp.${region}.amazonaws.com/${userPool.id}`,
    audiences: [userPoolClient.id],
  },
});

type RouteAuth = false | "admin" | "user";

interface Route {
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  path?: string;
  handler: string;
  auth?: RouteAuth;
  link?: readonly unknown[];
}

interface RouteGroup {
  basePath: string;
  auth?: RouteAuth;
  link?: readonly unknown[];
  routes: Route[];
}

const handlerPath = (h: string) => `packages/functions/src/handlers/${h}`;

function buildRouteOptions(auth: RouteAuth | undefined) {
  if (auth === false) return undefined;
  if (auth === "user")
    return { auth: { jwt: { authorizer: userAuthorizer.id } } };
  return { auth: { jwt: { authorizer: adminAuthorizer.id } } };
}

const routeGroups: RouteGroup[] = [
  {
    basePath: "/static/categories",
    auth: "admin",
    link: [categoriesTable],
    routes: [
      { method: "GET", handler: "static/categories.list" },
      { method: "GET", path: "/{id}", handler: "static/categories.get" },
    ],
  },
  {
    basePath: "/static/requirements",
    auth: "admin",
    link: [requirementsTable],
    routes: [
      { method: "GET", handler: "static/requirements.list" },
      { method: "GET", path: "/{id}", handler: "static/requirements.get" },
    ],
  },
  {
    basePath: "/exercises",
    auth: "admin",
    routes: [
      {
        method: "GET",
        handler: "exercises/index.list",
        link: [exercisesTable, bucket],
      },
      {
        method: "POST",
        handler: "exercises/index.create",
        link: [exercisesTable, categoriesTable, requirementsTable, bucket],
      },
      {
        method: "GET",
        path: "/{id}",
        handler: "exercises/index.get",
        link: [exercisesTable, bucket],
      },
      {
        method: "PATCH",
        path: "/{id}",
        handler: "exercises/index.patch",
        link: [exercisesTable, categoriesTable, requirementsTable, bucket],
      },
      {
        method: "DELETE",
        path: "/{id}",
        handler: "exercises/index.remove",
        link: [exercisesTable, bucket],
      },
      {
        method: "POST",
        path: "/{id}/illustrations",
        handler: "exercises/illustrations.add",
        link: [exercisesTable, bucket],
      },
      {
        method: "DELETE",
        path: "/{id}/illustrations/{illustrationId}",
        handler: "exercises/illustrations.remove",
        link: [exercisesTable, bucket],
      },
    ],
  },
  {
    basePath: "/me/exercises",
    auth: "user",
    link: [exercisesTable, answersTable, bucket],
    routes: [
      {
        method: "GET",
        handler: "me/exercises.list",
        link: [exerciseAnswerFilterIndexTable],
      },
      { method: "GET", path: "/{id}", handler: "me/exercises.get" },
    ],
  },
  {
    basePath: "/uploads",
    auth: "user",
    link: [filesTable, bucket],
    routes: [
      { method: "POST", handler: "uploads/index.upload" },
      { method: "DELETE", path: "/{id}", handler: "uploads/index.remove" },
    ],
  },
  {
    basePath: "/users/me",
    auth: "user",
    link: [usersTable, filesTable, bucket],
    routes: [
      { method: "GET", handler: "users/index.get" },
      { method: "PATCH", handler: "users/index.patch" },
    ],
  },
];

for (const group of routeGroups) {
  for (const r of group.routes) {
    const fullPath = `${group.basePath}${r.path ?? ""}`;
    const auth = r.auth !== undefined ? r.auth : group.auth;
    const link = [...(group.link ?? []), ...(r.link ?? [])];
    api.route(
      `${r.method} ${fullPath}`,
      { handler: handlerPath(r.handler), link },
      buildRouteOptions(auth),
    );
  }
}
