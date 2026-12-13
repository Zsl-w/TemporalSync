/**
 * Personal Academic Homepage configuration (English-only).
 * Empty arrays or omitted optional fields are automatically hidden on `/`.
 */

export interface AcademicLink {
  id: 'scholar' | 'orcid' | 'github' | 'email' | 'cv';
  label: string;
  href: string;
  external?: boolean;
}

export interface ProfileMetric {
  id: string;
  icon?: 'github' | 'paper' | 'tools';
  label: string;
  value: string;
  href?: string;
  external?: boolean;
}

export interface ResearchInterest {
  label: string;
  icon?: 'database' | 'cpu' | 'shield' | 'terminal';
}

export interface BioSegment {
  text: string;
  tone?: 'plain' | 'bold' | 'accent' | 'accent2';
  href?: string;
}

export interface MeetMeAudio {
  audioUrl?: string;
  durationLabel: string;
  label: string;
  transcript: string;
}

export interface Publication {
  id: string;
  title: string;
  authors: string[];
  selfAuthor: string;
  authorMarks?: Record<string, string>;
  venue: string;
  year: number;
  category: 'journal' | 'conference' | 'preprint';
  isLead?: boolean;
  status?: string;
  highlights?: string[];
  thumbnail?: string;
  thumbnailBg?: string;
  coverMeta?: { left: string; right: string };
  summary: string;
  links?: {
    paper?: string;
    code?: string;
    doi?: string;
  };
  bibtex: string;
}

export interface TimelineEntry {
  id: string;
  period: string;
  title: string;
  organization: string;
  detail?: string;
  accent?: 'accent' | 'accent2';
}

export interface NewsEntry {
  id: string;
  date: string;
  text: string;
}

export interface HonorEntry {
  id: string;
  year: string;
  title: string;
  issuer?: string;
}

export interface ServiceEntry {
  id: string;
  role: string;
  venues: string[];
}

export interface SelectedProject {
  id: string;
  title: string;
  description: string;
  href: string;
  external?: boolean;
  tag: string;
  metaLabel: string;
  accent: 'accent' | 'accent2';
}

export interface AcademicProfile {
  name: string;
  pronunciationText: string;
  role: string;
  statusBadge: string;
  affiliation: string;
  location: string;
  email: string;
  avatarUrl?: string;
  metrics: ProfileMetric[];
  meetMe?: MeetMeAudio;
  bioParagraphs: BioSegment[][];
  researchInterests: ResearchInterest[];
  links: AcademicLink[];
  publications: Publication[];
  education: TimelineEntry[];
  experience: TimelineEntry[];
  service: ServiceEntry[];
  news: NewsEntry[];
  honors: HonorEntry[];
  projects: SelectedProject[];
}

export const academicProfile: AcademicProfile = {
  name: 'Junli Wang',
  pronunciationText: 'Junli Wang',
  role: 'Big Data Technology & Engineering',
  statusBadge: 'M.S. · Year 1',
  affiliation: 'School of AI in Medicine, Chongqing Medical University',
  location: 'Chongqing, China',
  email: 'wjunli1007@qq.com',
  avatarUrl: '/assets/avatar.webp',
  metrics: [
    {
      id: 'github',
      icon: 'github',
      label: 'GitHub',
      value: 'Zsl-w',
      href: 'https://github.com/Zsl-w',
      external: true,
    },
    {
      id: 'pubs',
      icon: 'paper',
      label: 'PLoS ONE',
      value: '2023',
      href: '#publications',
    },
    {
      id: 'tools',
      icon: 'tools',
      label: 'Tools',
      value: '4 live',
      href: '#projects',
    },
  ],
  bioParagraphs: [
    [
      { text: 'First-year M.S. student in ' },
      { text: 'Big Data Technology & Engineering', tone: 'accent' },
      { text: ' at the School of AI in Medicine, ' },
      { text: 'Chongqing Medical University', tone: 'bold' },
      { text: '. Previously completed undergraduate studies in ' },
      { text: 'Cyberspace Security', tone: 'accent' },
      { text: ' at the School of Information Science & Engineering, ' },
      { text: 'Xinjiang University', tone: 'bold' },
      { text: '.' },
    ],
    [
      { text: 'Outside research, I build lightweight software for technical reading, curated AI feeds, and publishing—including ' },
      { text: 'Lexora', tone: 'accent2', href: '/lexora/app' },
      { text: ', ' },
      { text: 'md2red', tone: 'accent2', href: '/md2red' },
      { text: ', ' },
      { text: 'shiyun-wechat-md', tone: 'accent2', href: '/shiyun-wechat-md' },
      { text: ', and ' },
      { text: 'TimeSync Agent', tone: 'accent2', href: '/hot' },
      { text: '.' },
    ],
  ],
  researchInterests: [
    { label: 'Big Data Engineering', icon: 'database' },
    { label: 'Medical AI', icon: 'cpu' },
    { label: 'Cyberspace Security', icon: 'shield' },
    { label: 'Research Tooling', icon: 'terminal' },
  ],
  links: [
    {
      id: 'email',
      label: 'Email',
      href: 'mailto:wjunli1007@qq.com',
    },
    {
      id: 'github',
      label: 'GitHub',
      href: 'https://github.com/Zsl-w',
      external: true,
    },
  ],
  publications: [
    {
      id: 'men2023hiit',
      title:
        'Effects of high-intensity interval training on physical morphology, cardiorespiratory fitness and metabolic risk factors of cardiovascular disease in children and adolescents: A systematic review and meta-analysis',
      authors: ['Jie Men', 'Shuangling Zou', 'Jia Ma', 'Chenmin Xiang', 'Shufeng Li', 'Junli Wang'],
      selfAuthor: 'Junli Wang',
      venue: 'PLoS ONE',
      year: 2023,
      category: 'journal',
      status: 'Open Access',
      highlights: ['47 studies · n = 2,995'],
      thumbnail: '/assets/publications/plos-one-cover.svg',
      thumbnailBg: '#1447F2',
      coverMeta: { left: 'Vol. 18 · No. 5', right: 'e0271845' },
      summary:
        'Systematic review and meta-analysis of 47 studies (2,995 children and adolescents). High-intensity interval training (HIIT) significantly improved cardiorespiratory fitness (VO2max, SBP, DBP, HRmax) and metabolic markers (TC, HDL-C), with no significant effect on BMI, BF%, WC, TG, or LDL-C.',
      links: {
        paper: 'https://pmc.ncbi.nlm.nih.gov/articles/PMC10174557/',
        doi: 'https://doi.org/10.1371/journal.pone.0271845',
      },
      bibtex: `@article{men2023effects,
  title={Effects of high-intensity interval training on physical morphology, cardiorespiratory fitness and metabolic risk factors of cardiovascular disease in children and adolescents: A systematic review and meta-analysis},
  author={Men, Jie and Zou, Shuangling and Ma, Jia and Xiang, Chenmin and Li, Shufeng and Wang, Junli},
  journal={PLoS ONE},
  volume={18},
  number={5},
  pages={e0271845},
  year={2023},
  publisher={Public Library of Science},
  doi={10.1371/journal.pone.0271845}
}`,
    },
  ],
  education: [
    {
      id: 'edu-ms',
      period: 'M.S. · Year 1',
      title: 'M.S. in Big Data Technology & Engineering',
      organization: 'School of AI in Medicine · Chongqing Medical University',
      accent: 'accent',
    },
    {
      id: 'edu-bs',
      period: 'Undergraduate',
      title: 'Undergraduate · Cyberspace Security',
      organization: 'School of Information Science & Engineering · Xinjiang University',
      accent: 'accent2',
    },
  ],
  experience: [],
  service: [],
  news: [],
  honors: [],
  projects: [
    {
      id: 'lexora',
      title: 'Lexora',
      description: 'Bilingual concept cards with an AI tutor.',
      href: '/lexora/app',
      tag: 'Reading',
      metaLabel: 'AI Concept Hub',
      accent: 'accent2',
    },
    {
      id: 'md2red',
      title: 'md2red',
      description: 'Markdown to Xiaohongshu editorial cards.',
      href: '/md2red',
      tag: 'Formatting',
      metaLabel: 'Markdown · Cards',
      accent: 'accent',
    },
    {
      id: 'shiyun-wechat-md',
      title: 'shiyun-wechat-md',
      description: 'Clean Markdown formatter for WeChat posts.',
      href: '/shiyun-wechat-md',
      tag: 'Formatting',
      metaLabel: 'Markdown · WeChat',
      accent: 'accent',
    },
    {
      id: 'timesync-agent',
      title: 'TimeSync Agent',
      description: 'Curated AI news & neuroimaging paper feed.',
      href: '/hot',
      tag: 'Feed',
      metaLabel: 'AI · Multi-Source',
      accent: 'accent2',
    },
  ],
};
