import React, { useMemo, useState } from 'react';
import { Sparkles, Send, Loader2, Bot, User } from 'lucide-react';
import { useSettings } from '../../../context/SettingsContext';
import { renderSafeMarkdown } from '../../../lib/markdown';
import type { TutorMessage } from '../types';

interface AITutorProps {
  conceptEnglish: string;
  messages: TutorMessage[];
  isLoading: boolean;
  onAsk: (question: string) => void;
}

function MarkdownMessage({ text }: { text: string }) {
  const html = useMemo(() => ({ __html: renderSafeMarkdown(text) }), [text]);
  return <div dangerouslySetInnerHTML={html} />;
}

export const AITutor: React.FC<AITutorProps> = ({ conceptEnglish, messages, isLoading, onAsk }) => {
  const { language } = useSettings();
  const isZh = language === 'zh';
  const [input, setInput] = useState('');
  const prompts = isZh
    ? ['举个简单的例子', '在科研或工程中如何应用？', '出两道题考考我']
    : ['Give me a simple example', 'How is it used in research or engineering?', 'Quiz me with two questions'];

  const handleSend = (questionText?: string) => {
    const query = questionText ?? input.trim();
    if (!query || isLoading) return;
    if (!questionText) setInput('');
    onAsk(query);
  };

  return (
    <div className="flex flex-col">
      <div className="flex items-center gap-2 mb-4">
        <div className="liquid-glass-thin grid size-8 shrink-0 place-items-center rounded-full text-ts-primary-ink">
          <Sparkles size={16} />
        </div>
        <h3 className="font-display font-semibold text-[18px] text-ts-ink">{isZh ? '向 AI 导师提问' : 'Ask AI Tutor'}</h3>
      </div>

      {/* Preset Prompt Chips */}
      <div className="flex flex-wrap gap-2 mb-6">
        {prompts.map((promptText) => (
          <button
            key={promptText}
            onClick={() => handleSend(promptText)}
            disabled={isLoading}
            className="liquid-card rounded-full px-3.5 py-2 text-left text-[13px] text-ts-ink disabled:cursor-wait"
          >
            {promptText}
          </button>
        ))}
      </div>

      {/* Message History */}
      {messages.length > 0 && (
        <div className="flex flex-col gap-4 mb-6 max-h-[420px] overflow-y-auto pr-2">
          {messages.map(msg => (
            <div
              key={msg.id}
              className={`flex gap-3 text-[14px] leading-relaxed ${
                msg.sender === 'user' ? 'justify-end' : 'justify-start'
              }`}
            >
              {msg.sender !== 'user' && (
                <div className="liquid-glass-thin mt-0.5 grid size-7 shrink-0 place-items-center rounded-full text-ts-primary-ink">
                  <Bot size={15} />
                </div>
              )}
              {msg.sender === 'user' ? (
                <div className="liquid-glass-thin min-w-0 max-w-[85%] rounded-2xl rounded-tr-md border border-ts-hairline p-3 whitespace-pre-wrap [overflow-wrap:anywhere] text-ts-ink sm:p-4">
                  {msg.text}
                </div>
              ) : (
                <div
                  className="liquid-glass-thick prose prose-ts dark:prose-invert min-w-0 max-w-[85%] overflow-x-auto rounded-2xl rounded-tl-md p-3 [overflow-wrap:anywhere] text-sm leading-relaxed text-ts-ink sm:p-4"
                >
                  {msg.sender === 'error'
                    ? <p role="alert">{isZh ? '暂时无法解答，请重试。' : 'Could not answer the question. Try again.'}</p>
                    : <MarkdownMessage text={msg.text} />}
                </div>
              )}
              {msg.sender === 'user' && (
                <div className="liquid-glass-thin mt-0.5 grid size-7 shrink-0 place-items-center rounded-full text-ts-muted">
                  <User size={15} />
                </div>
              )}
            </div>
          ))}
          {isLoading && (
            <div className="flex items-center gap-3 text-ts-muted text-sm py-2">
              <Loader2 size={16} className="animate-spin text-lexora-accent" />
              <span role="status">{isZh ? 'AI 导师正在回答…' : 'AI Tutor is answering…'}</span>
            </div>
          )}
        </div>
      )}

      {/* Custom Question Input */}
      <div className="flex items-center gap-2">
        <input
          type="text"
          aria-label={isZh ? '向 AI 导师提问' : 'Ask AI Tutor'}
          placeholder={isZh ? `针对 ${conceptEnglish} 提问…` : `Ask about ${conceptEnglish}…`}
          value={input}
          onChange={e => setInput(e.target.value)}
          onKeyDown={e => e.key === 'Enter' && handleSend()}
          disabled={isLoading}
          className="liquid-input min-h-11 min-w-0 flex-1 rounded-2xl px-3.5 text-sm text-ts-ink placeholder:text-ts-muted"
        />
        <button
          aria-label={isZh ? '发送' : 'Send'}
          onClick={() => handleSend()}
          disabled={isLoading || !input.trim()}
          className="liquid-btn-primary grid size-11 shrink-0 place-items-center rounded-full disabled:cursor-not-allowed disabled:opacity-50"
        >
          <Send size={18} />
        </button>
      </div>
    </div>
  );
};
