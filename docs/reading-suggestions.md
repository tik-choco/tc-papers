# Reading suggestions

English | [日本語](reading-suggestions.ja.md) | [中文](reading-suggestions.zh.md)

In Understanding mode, select a section in the outline and choose **Suggest what to read next**. Select the suggestion to open that section. The request uses the thesis, the current section and up to eight other sections from the outline.

Choose a System One model under **System One decision model** in model settings. This setting follows the default model until you choose a dedicated model. For mistl over HTTP, use the OpenAI-compatible listener with a base URL ending in `/v1`. For a room connection, the provider needs to share a System One model. If the service or model is unavailable, the focus panel shows a short status message and readers can continue using the outline and PDF. When no model is chosen, access is denied, or the route or model is missing, the message includes an **Open AI settings** button.

## Decision API integration

The installed mistai version supports a typed choice over `POST {baseUrl}/systemone` and over a room's OpenAI tunnel. The mistl Service API documents decision usage events. Inference uses the separate AI listener, which relays the decision to the upstream provider.

The current APIs support the reading suggestion. More precise setup and failure messages would require these upstream additions:

- **mistl** should document the inference endpoint alongside decision metering and advertise System One capability per model in its model listings. The settings picker currently relies on readers selecting a compatible model.
- **mistai** should expose a structured upstream error code when the decision endpoint supplies one. An HTTP 404 can indicate a missing route or a missing model, so the app prompts readers to check both.
- **mistai** should pass the decision request's abort signal through to room requests. HTTP requests use an app timeout and room requests use the configured room timeouts.
