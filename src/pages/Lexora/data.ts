import { Concept } from './types';

export const MOCK_CONCEPTS: Concept[] = [
  {
    id: 'synaptic-plasticity',
    domain: 'MEDICINE · NEUROSCIENCE',
    english: 'Synaptic Plasticity',
    chinese: '突触可塑性',
    pronunciation: '/sɪˈnæptɪk plæˈstɪsɪti/',
    conciseDefinition: '突触可塑性 (Synaptic Plasticity) 是指神经元之间的连接（突触）根据活动水平发生强度改变的能力。它是大脑学习、记忆形成以及从损伤中恢复的神经生物学基础。',
    deepExplanation: [
      '突触可塑性可以通过两种主要机制实现：长时程增强 (LTP) 和 长时程抑制 (LTD)。当突触两端的神经元频繁且同步地被激活时，LTP 会导致它们之间的信号传递变得更强；相反，如果活动不同步或频率很低，LTD 会减弱这种连接。',
      '这一理论最早由心理学家 Donald Hebb 在 1949 年提出，即著名的赫布理论（Hebbian Theory）："Cells that fire together, wire together" (一起放电的细胞连在一起)。',
      '在 AI 领域，人工神经网络中的权重更新（例如反向传播算法）正是受到了大脑突触可塑性的启发，尽管两者在具体计算机制上存在巨大差异。'
    ],
    learningState: 'learning',
    relations: [
      {
        id: 'action-potential',
        type: 'prerequisite',
        english: 'Action Potential',
        chinese: '动作电位'
      },
      {
        id: 'synaptic-plasticity',
        type: 'current',
        english: 'Synaptic Plasticity',
        chinese: '突触可塑性'
      },
      {
        id: 'ltp',
        type: 'derived',
        english: 'Long-term Potentiation',
        chinese: '长时程增强 (LTP)'
      },
      {
        id: 'ann',
        type: 'analogy',
        english: 'Artificial Neural Network',
        chinese: '人工神经网络'
      }
    ]
  },
  {
    id: 'backpropagation',
    domain: 'AI · MACHINE LEARNING',
    english: 'Backpropagation',
    chinese: '反向传播',
    pronunciation: '/ˌbækˌprɒpəˈɡeɪʃən/',
    conciseDefinition: '反向传播算法是训练人工神经网络最常用的方法。它通过计算损失函数关于网络权重的梯度，然后将误差从输出层向输入层反向传播，以此来更新权重，从而最小化预测误差。',
    deepExplanation: [
      '反向传播的核心是微积分中的链式法则（Chain Rule）。在正向传播计算出预测结果和误差后，反向传播从最后一层开始，逐层计算每个神经元的权重对最终误差的贡献（梯度）。',
      '这些梯度随后被优化器（如 SGD、Adam）用来更新网络权重。',
      '尽管反向传播在数学上非常有效，但它在生物学上并不合理，因为大脑中的神经元似乎没有直接的反向误差信号传递机制。'
    ],
    learningState: 'mastered',
    relations: [
      {
        id: 'gradient-descent',
        type: 'prerequisite',
        english: 'Gradient Descent',
        chinese: '梯度下降'
      },
      {
        id: 'backpropagation',
        type: 'current',
        english: 'Backpropagation',
        chinese: '反向传播'
      }
    ]
  },
  {
    id: 'transformer',
    domain: 'AI · MACHINE LEARNING',
    english: 'Transformer',
    chinese: 'Transformer模型',
    pronunciation: '/trænsˈfɔːrmər/',
    conciseDefinition: 'Transformer 是一种以注意力机制为核心的神经网络架构。自注意力让每个词元根据上下文聚合其他可见词元的信息，形成与语境相关的表示。',
    deepExplanation: [
      '在自注意力层中，每个位置的表示被映射为查询（Q）、键（K）和值（V）。查询与各个键的点积经过缩放和 softmax，得到用于聚合各个值的权重。多头注意力在不同的投影空间中并行执行这一过程，再合并各头的输出。',
      '原始 Transformer 使用位置编码提供词序信息，并将注意力层与逐位置前馈网络堆叠。它采用编码器—解码器结构：编码器处理输入序列，解码器通过交叉注意力读取编码器的输出，并通过因果掩码屏蔽未来词元。',
      'BERT 使用编码器堆叠来学习双向上下文表示，GPT 类模型则使用带因果掩码的解码器式堆叠来预测下一个词元。训练时，可以在一次前向计算中并行处理已知目标序列中的多个位置；自回归生成时，仍需逐步生成新词元。',
      '标准的全注意力需要计算词元对之间的分数，相关计算量随序列长度呈二次增长。这也是处理长文档时需要考虑的成本。',
    ],
    learningState: 'new',
    relations: [
      { id: 'self-attention', type: 'prerequisite', english: 'Self-Attention', chinese: '自注意力' },
      { id: 'positional-encoding', type: 'prerequisite', english: 'Positional Encoding', chinese: '位置编码' },
      { id: 'transformer', type: 'current', english: 'Transformer', chinese: 'Transformer模型' },
      { id: 'bert', type: 'derived', english: 'BERT', chinese: '双向 Transformer 编码器表示' },
      { id: 'gpt', type: 'derived', english: 'GPT', chinese: '生成式预训练 Transformer' },
    ],
  },
];

export const RECENT_SEARCHES = [
  { id: 'synaptic-plasticity', english: 'Synaptic Plasticity', chinese: '突触可塑性', time: '2小时前' },
  { id: 'backpropagation', english: 'Backpropagation', chinese: '反向传播', time: '5小时前' },
  { id: 'transformer', english: 'Transformer', chinese: 'Transformer模型', time: '1天前' },
];
