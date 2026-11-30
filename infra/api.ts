import { adminPool, adminPoolClient } from "./authAdmin";
import { alertsTopic } from "./alerts";
import { userPool, userPoolClient } from "./authUser";
import { apiThrottle } from "./throttling";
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
  transform: {
    stage: {
      defaultRouteSettings: apiThrottle.enabled
        ? {
            throttlingBurstLimit: apiThrottle.burstLimit,
            throttlingRateLimit: apiThrottle.rateLimit,
          }
        : undefined,
    },
  },
});

new aws.cloudwatch.MetricAlarm("ApiNearThrottleLimit", {
  namespace: "AWS/ApiGateway",
  metricName: "Count",
  dimensions: { ApiId: api.nodes.api.id, Stage: "$default" },
  statistic: "Sum",
  period: 60,
  evaluationPeriods: 1,
  comparisonOperator: "GreaterThanThreshold",
  threshold: apiThrottle.rateLimit * 60 * 0.8,
  treatMissingData: "notBreaching",
  alarmActions: [alertsTopic.arn],
  alarmDescription:
    "API request volume is approaching the configured throttle limit.",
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

const anyAuthorizer = api.addAuthorizer({
  name: "anyCognitoPool",
  lambda: {
    function: {
      handler: "packages/functions/src/authorizers/anyCognitoPool.handler",
      environment: {
        COGNITO_ADMIN_POOL_ID: adminPool.id,
        COGNITO_ADMIN_CLIENT_ID: adminPoolClient.id,
        COGNITO_USER_POOL_ID: userPool.id,
        COGNITO_USER_CLIENT_ID: userPoolClient.id,
      },
    },
    payload: "2.0",
    response: "simple",
    ttl: "5 minutes",
  },
});

type RouteAuth = false | "admin" | "user" | "any";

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
  if (auth === "any")
    return { auth: { lambda: anyAuthorizer.id } };
  return { auth: { jwt: { authorizer: adminAuthorizer.id } } };
}

const routeGroups: RouteGroup[] = [
  {
    basePath: "/static/categories",
    auth: "any",
    link: [categoriesTable],
    routes: [
      { method: "GET", handler: "static/categories.list" },
      { method: "GET", path: "/{id}", handler: "static/categories.get" },
    ],
  },
  {
    basePath: "/static/requirements",
    auth: "any",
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
      {
        method: "PUT",
        path: "/{id}/answer",
        handler: "me/answer.put",
        link: [exerciseAnswerFilterIndexTable],
      },
    ],
  },
  {
    basePath: "/me/answers",
    auth: "user",
    routes: [
      { method: "GET", path: "/stats", handler: "me/answers.stats" },
    ],
  },
  {
    basePath: "/me/recommendations",
    auth: "user",
    routes: [{ method: "GET", handler: "me/recommendations.list" }],
  },
  {
    basePath: "/me/reports",
    auth: "user",
    routes: [
      { method: "GET", handler: "me/reports.list" },
      { method: "POST", handler: "me/reports.create" },
    ],
  },
  {
    basePath: "/me/token-usage",
    auth: "user",
    routes: [{ method: "GET", handler: "me/tokenUsage.get" }],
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
