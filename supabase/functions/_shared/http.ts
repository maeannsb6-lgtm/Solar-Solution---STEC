export const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

export const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { ...corsHeaders, 'Content-Type': 'application/json' },
});

export const outputText = (response: { output?: Array<{ type?: string; content?: Array<{ type?: string; text?: string }> }> }) =>
  response.output?.flatMap((item) => item.content ?? []).find((part) => part.type === 'output_text')?.text ?? '';
