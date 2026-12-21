import { env, getDefaultAiModel, isAiConfigured } from '../config/env.js';
/**
 * Configurable server-side LLM client supporting Gemini, OpenAI, and Anthropic.
 * Uses native fetch so no secret keys ever touch frontend code and providers stay swappable.
 * Returns null if AI is disabled or unconfigured (never fakes an AI response).
 */
export async function generateLlmJson(systemPrompt, userPrompt) {
    if (!isAiConfigured)
        return null;
    const model = getDefaultAiModel();
    const provider = env.AI_PROVIDER;
    try {
        if (provider === 'gemini') {
            const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(env.AI_API_KEY)}`;
            const response = await fetch(endpoint, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    systemInstruction: { parts: [{ text: systemPrompt }] },
                    contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
                    generationConfig: {
                        temperature: env.AI_TEMPERATURE,
                        maxOutputTokens: env.AI_MAX_TOKENS,
                        responseMimeType: 'application/json',
                    },
                }),
            });
            if (!response.ok) {
                const errBody = await response.text();
                console.error('[AI Provider: Gemini] HTTP error', response.status, errBody);
                return null;
            }
            const data = (await response.json());
            const text = data.candidates?.[0]?.content?.parts?.[0]?.text;
            if (!text)
                return null;
            return { text, provider, model };
        }
        if (provider === 'openai') {
            const response = await fetch('https://api.openai.com/v1/chat/completions', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    Authorization: `Bearer ${env.AI_API_KEY}`,
                },
                body: JSON.stringify({
                    model,
                    temperature: env.AI_TEMPERATURE,
                    max_tokens: env.AI_MAX_TOKENS,
                    response_format: { type: 'json_object' },
                    messages: [
                        { role: 'system', content: systemPrompt },
                        { role: 'user', content: userPrompt },
                    ],
                }),
            });
            if (!response.ok) {
                console.error('[AI Provider: OpenAI] HTTP error', response.status, await response.text());
                return null;
            }
            const data = (await response.json());
            const text = data.choices?.[0]?.message?.content;
            if (!text)
                return null;
            return { text, provider, model };
        }
        if (provider === 'anthropic') {
            const response = await fetch('https://api.anthropic.com/v1/messages', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'x-api-key': env.AI_API_KEY,
                    'anthropic-version': '2023-06-01',
                },
                body: JSON.stringify({
                    model,
                    max_tokens: env.AI_MAX_TOKENS,
                    temperature: env.AI_TEMPERATURE,
                    system: systemPrompt,
                    messages: [{ role: 'user', content: userPrompt }],
                }),
            });
            if (!response.ok) {
                console.error('[AI Provider: Anthropic] HTTP error', response.status, await response.text());
                return null;
            }
            const data = (await response.json());
            const text = data.content?.find((c) => c.type === 'text')?.text;
            if (!text)
                return null;
            return { text, provider, model };
        }
        return null;
    }
    catch (err) {
        console.error(`[AI Provider: ${provider}] Request failed:`, err);
        return null;
    }
}
export function safeParseJson(raw) {
    try {
        const cleaned = raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
        return JSON.parse(cleaned);
    }
    catch {
        return null;
    }
}
