const OpenAI = require('openai');

const openai = new OpenAI({
  apiKey: process.env.OPENAI_API_KEY,
});

const assistantId = process.env.OPENAI_ASSISTANT_ID;

const MAX_BODY_BYTES = 16384;
const MAX_MESSAGE_LENGTH = 2000;
const MAX_PROMPT_TOKENS = 4096;
const MAX_COMPLETION_TOKENS = 1024;

function jsonResponse(statusCode, payload) {
  return {
    statusCode,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  };
}

exports.handler = async function (event, context) {
  if (!event || event.httpMethod !== 'POST') {
    return { statusCode: 405, body: 'Method Not Allowed' };
  }

  if (typeof event.body !== 'string' || Buffer.byteLength(event.body, 'utf8') > MAX_BODY_BYTES) {
    return jsonResponse(400, { error: 'El cuerpo de la solicitud es inválido o supera el tamaño máximo permitido.' });
  }

  let payload;
  try {
    payload = JSON.parse(event.body);
  } catch {
    return jsonResponse(400, { error: 'El cuerpo de la solicitud debe ser un JSON válido.' });
  }

  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return jsonResponse(400, { error: 'El cuerpo de la solicitud debe ser un objeto JSON.' });
  }

  const { message } = payload;
  if (typeof message !== 'string') {
    return jsonResponse(400, { error: 'El campo "message" debe ser una cadena de texto.' });
  }

  const trimmedMessage = message.trim();
  if (trimmedMessage.length === 0) {
    return jsonResponse(400, { error: 'El mensaje no puede estar vacío.' });
  }

  if (trimmedMessage.length > MAX_MESSAGE_LENGTH) {
    return jsonResponse(400, {
      error: `El mensaje supera el límite máximo de ${MAX_MESSAGE_LENGTH} caracteres.`,
    });
  }

  try {
    const thread = await openai.beta.threads.create();

    await openai.beta.threads.messages.create(thread.id, {
      role: 'user',
      content: trimmedMessage,
    });
    
    // Usamos un método más moderno y robusto que espera la respuesta
    const run = await openai.beta.threads.runs.createAndPoll(thread.id, {
      assistant_id: assistantId,
      max_prompt_tokens: MAX_PROMPT_TOKENS,
      max_completion_tokens: MAX_COMPLETION_TOKENS,
    });

    if (run.status === 'completed') {
      const messages = await openai.beta.threads.messages.list(run.thread_id);
      const assistantResponse = messages.data.find(m => m.role === 'assistant');
      const reply = assistantResponse?.content?.[0]?.text?.value || "No pude obtener una respuesta.";
      
      return jsonResponse(200, { reply });
    } else {
      // Si el estado no es 'completed', informamos del problema
      console.log(`El estado del asistente es: ${run.status}`);
      return jsonResponse(500, { error: 'La ejecución del asistente no se completó.' });
    }
  } catch (error) {
    console.error('Error al procesar la solicitud:', error);
    return jsonResponse(500, { error: 'Hubo un error en el servidor.' });
  }
};