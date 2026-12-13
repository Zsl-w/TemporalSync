import React from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, BookOpen, Check, Download, ExternalLink, Layers3, MessageCircle, MousePointer2 } from 'lucide-react';
import { useSettings } from '../../context/SettingsContext';

const supportUrl = 'https://lexora-support.wangzouszz.chatgpt.site/support';
const privacyUrl = 'https://lexora-support.wangzouszz.chatgpt.site/privacy';
const downloadUrl = 'https://github.com/Zsl-w/Lexora/releases/download/v0.8.7/lexora-extension-0.8.7-chrome.zip';

export const Lexora: React.FC = () => {
  const { language } = useSettings();
  const isZh = language === 'zh';
  const copy = isZh ? {
    eyebrow: 'LEXORA · 浏览器扩展', title: '读到不懂的专业术语，\n当场弄明白。', subtitle: 'Lexora 是一个轻量的划词解读工具。选中术语、缩写或一段话，它会结合上下文，给出清楚的中英文对应、简要解释与可继续追问的入口。',
    test: 'v0.8.7 · 公开测试中', primary: '下载 v0.8.7', secondary: '查看使用演示', what: '不是翻译，是理解。', whatText: '普通划词工具只告诉你“怎么翻”。Lexora 更关心它在这段文字里“指什么、为什么重要、还可以问什么”。',
    features: [['划词即问', '选中词、缩写、句子或多个关键词，L 解读会在选区末尾出现。'], ['把上下文算进去', '识别术语所在的句子和周围信息，避免脱离语境的字面翻译。'], ['从快到深', '先呈现一句话和简要说明；需要时再展开深入解读、来源和继续追问。']],
    flow: '使用方式', steps: [['划选', '在网页、论文或输入框里选中想弄懂的内容。'], ['点击 L 解读', '悬浮入口就在选区下方，无需切换页面。'], ['继续探索', '从一句话理解开始，按需要展开简要、深入或向 AI 追问。']],
    madeFor: '为阅读中的“卡住一秒”而做', madeForText: '医学、AI 只是起点。Lexora 面向所有需要理解专业表达的阅读场景，并会随着使用逐步拓展。',
    sourceTitle: '深入时，才去找出处', sourceText: '需要深入解读时，Lexora 会按主题检索公开学术来源，并将引用直接标在对应说明旁。引用用于帮助回查，不替代专业判断。',
    ctaTitle: '让专业阅读，少一点中断。', ctaText: 'Lexora 正在公开测试。下载后解压文件，并在 Chrome 的开发者模式中加载已解压的扩展程序；也欢迎把你遇到的术语和问题告诉我们。', apply: '下载 v0.8.7', feedback: '反馈或建议', privacy: '隐私政策', web: '打开在线概念智库',
  } : {
    eyebrow: 'LEXORA · BROWSER EXTENSION', title: 'Understand specialist terms\nwithout leaving the page.', subtitle: 'Lexora is a lightweight selection assistant. Highlight a term, acronym, phrase, or sentence to get a contextual explanation, bilingual mapping, and a place to keep asking.',
    test: 'v0.8.7 · PUBLIC BETA', primary: 'Download v0.8.7', secondary: 'See it in action', what: 'Not just translation. Understanding.', whatText: 'Translation tells you what a word says. Lexora helps you understand what it means here, why it matters, and what to explore next.',
    features: [['Ask from a selection', 'Highlight words, acronyms, sentences, or multiple keywords. The L action appears at the end of your selection.'], ['Keep the context', 'Lexora reads the surrounding sentence so answers do not stop at a literal translation.'], ['Start fast, go deeper', 'Get a one-line answer first, then open concise detail, sources, and follow-up questions when needed.']],
    flow: 'HOW IT WORKS', steps: [['Highlight', 'Select the part you want to understand on a page, paper, or in a text field.'], ['Click L', 'The compact action appears directly below your selection.'], ['Keep exploring', 'Start with a quick definition, then expand or ask AI for more.']],
    madeFor: 'Built for the small moments that stop your reading', madeForText: 'Medicine and AI are only the start. Lexora is designed for any reading context where specialist language gets in the way.',
    sourceTitle: 'Sources only when you go deeper', sourceText: 'For in-depth explanations, Lexora searches public scholarly sources by topic and places citations next to the relevant claims. Citations support verification; they do not replace professional judgement.',
    ctaTitle: 'Keep your reading in flow.', ctaText: 'Lexora is in public beta. Download the ZIP, extract it, and load the unpacked extension from Chrome developer mode. Then tell us which terms or moments it should handle better.', apply: 'Download v0.8.7', feedback: 'Feedback or support', privacy: 'Privacy policy', web: 'Open Web Concept Library',
  };

  return <div className="overflow-hidden text-ts-ink">
    <section className="px-4 pt-6 sm:px-6 md:pt-10">
      <div className="liquid-glass relative mx-auto grid max-w-7xl items-center gap-10 overflow-hidden rounded-[2rem] px-5 py-12 sm:px-8 md:grid-cols-2 md:px-12 md:py-20 lg:gap-16">
        <div className="flex flex-col justify-center">
          <div className="liquid-glass-thin mb-6 w-fit rounded-full px-3.5 py-1.5 text-xs font-semibold tracking-wide text-ts-body">{copy.eyebrow}</div>
          <h1 className="whitespace-pre-line text-4xl font-semibold leading-[1.15] tracking-[-0.045em] md:text-5xl lg:text-[54px]">{copy.title}</h1>
          <p className="mt-7 max-w-xl text-base leading-8 text-ts-body md:text-lg">{copy.subtitle}</p>
          <div className="mt-9 flex flex-wrap gap-3"><Link to="/lexora/app" className="liquid-btn-primary inline-flex items-center gap-2 rounded-full px-5 py-3 text-sm font-semibold"><BookOpen size={16} />{copy.web}</Link><a href={downloadUrl} rel="noopener noreferrer" className="liquid-btn inline-flex items-center gap-2 rounded-full px-5 py-3 text-sm font-medium text-ts-ink"><Download size={16} />{copy.primary}</a><a href="#how-it-works" className="inline-flex items-center gap-2 rounded-full px-4 py-3 text-sm font-medium text-ts-body hover:underline"><ArrowRight size={16} />{copy.secondary}</a></div>
          <p className="mt-5 text-xs tracking-wide text-ts-muted">{copy.test}</p>
        </div>
        <div className="liquid-glass relative mx-auto w-full max-w-[640px] self-center rounded-[1.5rem] p-2 sm:p-3"><img src="/assets/lexora/ai-result.webp" decoding="async" fetchPriority="high" alt={isZh ? 'Lexora 扩展在网页上展示所选术语的解释和追问入口' : 'Lexora extension showing an explanation and follow-up options for a selected term'} className="block w-full rounded-[1rem]" /></div>
      </div>
    </section>

    <section className="mx-auto grid max-w-7xl gap-10 px-6 py-20 md:px-12 md:py-24 lg:grid-cols-[0.75fr_1.25fr]">
      <div><h2 className="text-3xl font-semibold tracking-[-0.035em] md:text-4xl">{copy.what}</h2><p className="mt-5 max-w-md leading-8 text-ts-muted">{copy.whatText}</p></div>
      <div className="grid gap-4 sm:grid-cols-3">{copy.features.map(([title, text], index) => <article key={title} className="liquid-card rounded-[1.5rem] p-5 lg:p-6"><div className="mb-8 text-ts-ink">{index === 0 ? <MousePointer2 size={22} /> : index === 1 ? <Layers3 size={22} /> : <MessageCircle size={22} />}</div><h3 className="font-semibold text-ts-ink">{title}</h3><p className="mt-3 text-sm leading-6 text-ts-body">{text}</p></article>)}</div>
    </section>

    <section id="how-it-works" className="mx-auto max-w-7xl px-6 py-20 md:px-12 md:py-24">
      <h2 className="text-xs font-semibold tracking-[0.18em] text-ts-ink">{copy.flow}</h2>
      <ol className="mt-8 grid gap-5 md:grid-cols-3">
        {copy.steps.map(([title, text]) => (
          <li key={title} className="liquid-card rounded-[1.5rem] p-6">
            <h3 className="text-xl font-semibold text-ts-ink">{title}</h3>
            <p className="mt-3 leading-7 text-ts-body">{text}</p>
          </li>
        ))}
      </ol>
    </section>

    <section className="mx-auto grid max-w-7xl gap-10 px-6 py-20 md:grid-cols-2 md:px-12 md:py-28"><div className="liquid-glass overflow-hidden rounded-[1.5rem] p-2"><img src="/assets/lexora/selection.webp" loading="lazy" decoding="async" alt={isZh ? '网页选中文字后，选区下方出现 Lexora 的 L 解读按钮' : 'Lexora L button below a highlighted passage on a webpage'} className="h-full w-full rounded-[1rem] object-cover" /></div><div className="flex flex-col justify-center"><BookOpen className="text-ts-ink" size={25} /><h2 className="mt-5 text-3xl font-semibold tracking-[-0.035em] md:text-4xl text-ts-ink">{copy.madeFor}</h2><p className="mt-5 max-w-lg leading-8 text-ts-muted">{copy.madeForText}</p><div className="mt-8 flex items-start gap-3 liquid-glass-thin rounded-2xl p-4 text-sm leading-6 text-ts-body"><Check className="mt-0.5 shrink-0 text-ts-ink" size={17} />{copy.sourceText}</div><h3 className="mt-7 font-semibold text-ts-ink">{copy.sourceTitle}</h3></div></section>

    <section><div className="mx-auto max-w-4xl px-6 py-20 text-center md:py-28"><h2 className="mt-6 text-3xl font-semibold tracking-[-0.04em] md:text-5xl">{copy.ctaTitle}</h2><p className="mx-auto mt-5 max-w-2xl leading-8 text-ts-muted">{copy.ctaText}</p><div className="mt-8 flex flex-wrap justify-center gap-3"><a href={downloadUrl} rel="noopener noreferrer" className="liquid-btn-primary inline-flex items-center gap-2 rounded-full px-5 py-3 text-sm font-semibold"><Download size={16} />{copy.apply}</a><a href={supportUrl} target="_blank" rel="noopener noreferrer" className="liquid-btn inline-flex items-center gap-2 rounded-full px-5 py-3 text-sm font-medium text-ts-ink"><ExternalLink size={16} />{copy.feedback}</a></div><div className="mt-7 flex justify-center gap-5 text-xs text-ts-muted underline underline-offset-4"><a href={privacyUrl} target="_blank" rel="noopener noreferrer">{copy.privacy}</a></div></div></section>
  </div>;
};
