const webOrigin = process.env.SM_WEB_URL?.replace(/\/+$/, "");

const callbackUrls = [
  ...($app.stage === "production"
    ? []
    : ["https://oauth.pstmn.io/v1/callback", "http://localhost:5173/callback"]),
  ...(webOrigin ? [`${webOrigin}/callback`] : []),
];

const logoutUrls = [
  ...($app.stage === "production"
    ? []
    : ["https://oauth.pstmn.io/v1/callback", "http://localhost:5173/"]),
  ...(webOrigin ? [`${webOrigin}/`] : []),
];

export const adminPool = new sst.aws.CognitoUserPool("Admin", {
  usernames: ["email"],
  transform: {
    userPool: {
      adminCreateUserConfig: {
        allowAdminCreateUserOnly: true,
      },
      passwordPolicy: {
        minimumLength: 12,
        requireUppercase: true,
        requireLowercase: true,
        requireNumbers: true,
        requireSymbols: true,
      },
    },
  },
});

export const adminPoolDomain = new aws.cognito.UserPoolDomain(
  "AdminDomain",
  {
    domain: $interpolate`smartmath-admin-${$app.stage}`,
    userPoolId: adminPool.id,
  },
);

export const adminPoolClient = adminPool.addClient("AdminWeb", {
  transform: {
    client: {
      allowedOauthFlowsUserPoolClient: true,
      allowedOauthFlows: ["code"],
      allowedOauthScopes: ["openid", "email", "profile"],
      callbackUrls,
      logoutUrls,
      supportedIdentityProviders: ["COGNITO"],
    },
  },
});
