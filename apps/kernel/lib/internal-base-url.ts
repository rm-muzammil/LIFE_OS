interface RequestWithNextUrl {
  nextUrl: {
    origin: string;
  };
}

interface InternalBaseUrlEnvironment {
  INTERNAL_BASE_URL?: string;
  VERCEL_PROJECT_PRODUCTION_URL?: string;
}

function parseConfiguredBaseUrl(value: string, name: string): string {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`${name} must be a valid HTTPS origin without a path`);
  }
  if (
    url.protocol !== 'https:' ||
    !url.hostname ||
    url.pathname !== '/' ||
    url.search ||
    url.hash ||
    url.username ||
    url.password
  ) {
    throw new Error(`${name} must be a valid HTTPS origin without a path`);
  }
  return url.origin;
}

export function getInternalBaseUrl(
  req: RequestWithNextUrl,
  env: InternalBaseUrlEnvironment = {
    INTERNAL_BASE_URL: process.env.INTERNAL_BASE_URL,
    VERCEL_PROJECT_PRODUCTION_URL: process.env.VERCEL_PROJECT_PRODUCTION_URL,
  }
): string {
  if (env.INTERNAL_BASE_URL) {
    return parseConfiguredBaseUrl(env.INTERNAL_BASE_URL, 'INTERNAL_BASE_URL');
  }
  if (env.VERCEL_PROJECT_PRODUCTION_URL) {
    return parseConfiguredBaseUrl(
      `https://${env.VERCEL_PROJECT_PRODUCTION_URL}`,
      'VERCEL_PROJECT_PRODUCTION_URL'
    );
  }
  return req.nextUrl.origin;
}
