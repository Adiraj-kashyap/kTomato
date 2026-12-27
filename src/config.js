// Reports every problem at once, so a broken deploy is fixed in one go.
export function loadConfig(env = process.env) {
  const problems = [];
  const text = (name) => {
    if (!env[name]) problems.push(`${name} is missing`);
    return env[name];
  };
  const integer = (name, fallback, min, max) => {
    const value = env[name] ? Number(env[name]) : fallback;
    if (!Number.isInteger(value) || value < min || value > max) problems.push(`${name} must be a whole number from ${min} to ${max}`);
    return value;
  };
  const config = {
    production: env.NODE_ENV === 'production',
    logLevel: env.LOG_LEVEL || 'info',
    commit: env.RENDER_GIT_COMMIT || null,
    port: integer('PORT', 3000, 0, 65535),
    databaseUrl: text('DATABASE_URL'),
    redisUrl: text('REDIS_URL'),
    jwtSecret: text('JWT_SECRET'),
    webhookSecret: text('PAYMENT_WEBHOOK_SECRET'),
    autoAcceptOnPayment: env.AUTO_ACCEPT_ON_PAYMENT !== 'false',
    evalEnabled: env.EVAL_ENABLED === 'true',
    openrouterKey: env.OPENROUTER_API_KEY || null, // without it, support answers from the template
    openrouterModels: (env.OPENROUTER_MODELS || 'nvidia/nemotron-3.5-lightning:free,openrouter/free').split(',').map((model) => model.trim()).filter(Boolean),
    batching: env.BATCHING !== 'false',
    surge: env.SURGE !== 'false',
    offerTtlSeconds: integer('OFFER_TTL_SECONDS', 30, 1, 3600),
  };
  if (config.jwtSecret && config.jwtSecret.length < 32) problems.push('JWT_SECRET must have at least 32 characters');
  if (problems.length) throw new Error(`Bad configuration:\n- ${problems.join('\n- ')}`);
  return Object.freeze(config);
}
