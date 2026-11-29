import type {
  APIGatewayRequestAuthorizerEventV2,
  APIGatewayRequestSimpleAuthorizerHandlerV2WithContext,
} from "aws-lambda";
import { CognitoJwtVerifier } from "aws-jwt-verify";

interface AuthContext {
  sub: string;
}

const verifier = CognitoJwtVerifier.create([
  {
    userPoolId: process.env.COGNITO_ADMIN_POOL_ID!,
    clientId: process.env.COGNITO_ADMIN_CLIENT_ID!,
    tokenUse: "access",
  },
  {
    userPoolId: process.env.COGNITO_USER_POOL_ID!,
    clientId: process.env.COGNITO_USER_CLIENT_ID!,
    tokenUse: "access",
  },
]);

export const handler: APIGatewayRequestSimpleAuthorizerHandlerV2WithContext<AuthContext> = async (
  event: APIGatewayRequestAuthorizerEventV2,
) => {
  const header = event.headers?.authorization ?? event.headers?.Authorization;
  const token = header?.replace(/^Bearer\s+/i, "");
  if (!token) return { isAuthorized: false, context: { sub: "" } };

  try {
    const payload = await verifier.verify(token);
    return { isAuthorized: true, context: { sub: payload.sub } };
  } catch {
    return { isAuthorized: false, context: { sub: "" } };
  }
};
