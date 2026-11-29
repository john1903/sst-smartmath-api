import { GetParameterCommand, SSMClient } from "@aws-sdk/client-ssm";

const DEFAULTS = {
  enabled: "true",
  rateLimit: "25",
  burstLimit: "50",
};

const paramPrefix = `/smartmath/${$app.stage}/api/throttle`;
const ssm = new SSMClient({});

async function currentValue(name: keyof typeof DEFAULTS): Promise<string> {
  try {
    const res = await ssm.send(
      new GetParameterCommand({ Name: `${paramPrefix}/${name}` }),
    );
    return res.Parameter?.Value ?? DEFAULTS[name];
  } catch {
    return DEFAULTS[name];
  }
}

function createParameter(name: keyof typeof DEFAULTS) {
  return new aws.ssm.Parameter(
    `ApiThrottle${name[0].toUpperCase()}${name.slice(1)}`,
    {
      name: `${paramPrefix}/${name}`,
      type: "String",
      value: DEFAULTS[name],
    },
    { ignoreChanges: ["value"] },
  );
}

createParameter("enabled");
createParameter("rateLimit");
createParameter("burstLimit");

const [enabledRaw, rateLimitRaw, burstLimitRaw] = await Promise.all([
  currentValue("enabled"),
  currentValue("rateLimit"),
  currentValue("burstLimit"),
]);

export const apiThrottle = {
  enabled: enabledRaw === "true",
  rateLimit: Number(rateLimitRaw),
  burstLimit: Number(burstLimitRaw),
};
