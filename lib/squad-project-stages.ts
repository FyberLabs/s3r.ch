export const squadProjectStages = ["design", "task-breakdown", "execution", "result-review", "testing"] as const;
export type ProjectStage = typeof squadProjectStages[number];

export const squadProjectStageLabels: Record<ProjectStage, string> = {
  design: "Design",
  "task-breakdown": "Task breakdown",
  execution: "Execution",
  "result-review": "Result review",
  testing: "Testing",
};

export function isProjectStage(value: unknown): value is ProjectStage {
  return squadProjectStages.some(stage => stage === value);
}
