import { handleApiRequest } from '../../shared/api-handler';

export async function onRequest(context: {
  request: Request;
  env: Record<string, string>;
  params: Record<string, string>;
}): Promise<Response> {
  return handleApiRequest(context.request, context.env, { runtime: 'edgeone' });
}
