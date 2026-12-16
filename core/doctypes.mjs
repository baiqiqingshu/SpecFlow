// 受管文档类型目录（唯一事实来源）。后端初始化/校验与前端新建文档弹框、目录标题均由此派生。
export const docKinds = {
  project: [
    { key: 'index', title: '项目总览', desc: '概述、规范索引、项目规则、术语' },
    { key: 'architecture', title: '架构与数据库', desc: '架构设计、模块边界、数据库表结构' },
    { key: 'features', title: '功能与业务规则', desc: '功能清单、业务规则、示例' },
    { key: 'evolution', title: '演进与技术债', desc: '演进记录、技术债清单' }
  ],
  ar: [
    { key: 'requirement', title: '需求说明', desc: '背景、范围、验收标准' },
    { key: 'design', title: '设计方案', desc: '方案、接口、数据与风险' },
    { key: 'delivery', title: '交付说明', desc: '交付内容、验证结果、规范变更' }
  ],
  issue: [
    { key: 'phenomenon', title: '问题现象', desc: '复现步骤、现象、影响范围' },
    { key: 'cause', title: '问题原因', desc: '根因分析与证据' },
    { key: 'solution', title: '处理方案', desc: '修复方案、改动点、风险' },
    { key: 'test-steps', title: '测试步骤', desc: '验证步骤与预期结果' },
    { key: 'delivery-report', title: '交付实施报告', desc: '实施过程、发布与回滚' },
    { key: 'update-report', title: '项目文档与用例更新报告', desc: '项目文档与测试用例的同步更新' }
  ]
}
// 历史文档：不再自动创建，已存在的文件继续可读、可编辑、可检索。
export const legacyDocs = {
  rules: '项目规则', debt: '技术债', database: '数据库设计', 'business-rules': '业务规则', examples: '示例', cases: '测试用例',
  'spec-delta': '规范变更', plan: '实施方案', 'cases-delta': '测试用例变更'
}
export const docTitle = (type, key) => docKinds[type]?.find(k => k.key === key)?.title ?? legacyDocs[key] ?? key
