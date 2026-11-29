const enrolledEmails = (process.env.SM_ALERTS_EMAILS ?? "")
  .split(",")
  .map((e) => e.trim())
  .filter(Boolean);

export const alertsTopic = new sst.aws.SnsTopic("OpsAlerts");

enrolledEmails.forEach((email, i) => {
  new aws.sns.TopicSubscription(`OpsAlertsEmail${i}`, {
    topic: alertsTopic.arn,
    protocol: "email",
    endpoint: email,
  });
});
