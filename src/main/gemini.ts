// The Gemini client for the whole app.
// Since version 3 Google's library asks the address "v1" by default. The standard text model "gemini-flash-latest", some preview models,
// voices and Gemini Omni (video) are only on "v1beta", so the app always asks "v1beta".
import { GoogleGenAI } from "@google/genai";

export const gemini = (apiKey: string): GoogleGenAI => new GoogleGenAI({ apiKey, apiVersion: "v1beta" });
