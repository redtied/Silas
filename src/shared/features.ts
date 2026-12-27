export const OPTIONAL_FEATURES = ['claude', 'gpt', 'agent', 'translation', 'sync', 'chat'] as const
export type OptionalFeature = typeof OPTIONAL_FEATURES[number]
export type FeatureSettings = Partial<Record<OptionalFeature, boolean>>

// Missing switches preserve the behavior of existing installs and imported settings.
export function featureEnabled(settings: FeatureSettings | undefined, feature: OptionalFeature): boolean {
  return settings?.[feature] !== false
}

export function mergeFeatures(current: FeatureSettings | undefined, patch: unknown): FeatureSettings {
  const result: FeatureSettings = {}
  for (const id of OPTIONAL_FEATURES) {
    result[id] = featureEnabled(current, id)
    if (patch && typeof patch === 'object' && Object.hasOwn(patch, id) && typeof (patch as FeatureSettings)[id] === 'boolean') result[id] = (patch as FeatureSettings)[id]
  }
  return result
}
