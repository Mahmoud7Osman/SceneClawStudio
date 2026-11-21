// kind -> executor. Register new run kinds here.
import agent from './agent.js';
import render from './render.js';
import pipeline from './pipeline.js';
import tool from './tool.js';
import split from './split.js';
import skill from './skill.js';
import speech from './speech.js';
import narration from './narration.js';
import research from './research.js';
import autocut from './autocut.js';
import webcontext from './webcontext.js';
import pptx from './pptx.js';
import { registerExecutors } from '../runs.js';
export const executors = { agent, render, pipeline, tool, split, skill, speech, narration, research, autocut, webcontext, pptx };
registerExecutors(executors);
