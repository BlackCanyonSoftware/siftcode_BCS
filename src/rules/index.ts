import { clickOnStaticElement } from './accessibility/click-handlers.js';
import { documentWithoutLanguage } from './accessibility/document-language.js';
import { emptyControl } from './accessibility/empty-controls.js';
import { unlabeledFormField } from './accessibility/form-labels.js';
import { imageWithoutAlt } from './accessibility/image-alt.js';
import { positiveTabIndex } from './accessibility/tab-index.js';
import { importCycles } from './architecture/import-cycles.js';
import { layerDirection } from './architecture/layer-direction.js';
import {
  componentMissingFromDiagrams,
  diagramNamesMissingModule,
} from './documentation/design-drift.js';
import { staleDesignDocuments } from './documentation/design-doc-freshness.js';
import { designDocumentsNamingMissingFiles } from './documentation/stale-references.js';
import {
  diagramsWithoutDecisionRecords,
  documentationWithoutDiagrams,
  noDesignDocumentation,
  unreferencedDiagrams,
} from './documentation/design-documentation.js';
import { classCohesion, classSize } from './design/class-rules.js';
import { lawOfDemeter } from './design/law-of-demeter.js';
import { moduleFanOut } from './design/module-fan-out.js';
import { serviceLocator } from './design/service-locator.js';
import { hotspots } from './git/hotspots.js';
import { decoderWithoutFuzzTarget } from './testing/decoders.js';
import { noAdvancedTesting, noAutomatedTests } from './testing/readiness.js';
import {
  dependencyLicenseConflicts,
  unknownDependencyLicenses,
} from './licenses/dependency-license-rules.js';
import {
  licenseDeclarationMismatch,
  licenseNotices,
  noLicense,
  spdxHeaders,
  undocumentedThirdPartyLicenses,
  unrecognizedLicenseFile,
} from './licenses/project-license-rules.js';
import { cyclomaticComplexity } from './metrics/cyclomatic-complexity.js';
import { fileLength } from './metrics/file-length.js';
import { remoteCallWithoutTimeout, timeoutWrittenIntoCall } from './resilience/remote-calls.js';
import { remoteCallsWithoutRetry } from './resilience/retry.js';
import { functionLength } from './metrics/function-length.js';
import { unitMaintainabilityIndex } from './metrics/maintainability-index.js';
import { nestingDepth } from './metrics/nesting-depth.js';
import { parameterCount } from './metrics/parameter-count.js';
import { commandInjection } from './security/command-injection.js';
import { dynamicEvaluation } from './security/dynamic-evaluation.js';
import { hardcodedCredentials } from './security/hardcoded-credentials.js';
import { insecureDeserialization } from './security/insecure-deserialization.js';
import { pathTraversal } from './security/path-traversal.js';
import { requestForgery } from './security/request-forgery.js';
import { sqlInjection } from './security/sql-injection.js';
import { tlsVerification } from './security/tls-verification.js';
import { weakCryptography } from './security/weak-cryptography.js';
import {
  floatingVersions,
  missingLockfile,
  remoteDependencies,
} from './supply-chain/dependency-rules.js';
import {
  missingContinuousIntegration,
  missingDependencyUpdates,
  missingSbom,
  missingSecretScanning,
} from './supply-chain/repository-hygiene.js';
import type { RuleDefinition } from './types.js';

/** Every rule SiftCode ships, in id order. Adding a rule means adding it here. */
export const ALL_RULES: readonly RuleDefinition[] = [
  importCycles,
  layerDirection,
  lawOfDemeter,
  serviceLocator,
  classSize,
  classCohesion,
  moduleFanOut,
  noDesignDocumentation,
  documentationWithoutDiagrams,
  diagramsWithoutDecisionRecords,
  unreferencedDiagrams,
  staleDesignDocuments,
  designDocumentsNamingMissingFiles,
  diagramNamesMissingModule,
  componentMissingFromDiagrams,
  hotspots,
  noLicense,
  unrecognizedLicenseFile,
  licenseDeclarationMismatch,
  licenseNotices,
  undocumentedThirdPartyLicenses,
  spdxHeaders,
  dependencyLicenseConflicts,
  unknownDependencyLicenses,
  functionLength,
  cyclomaticComplexity,
  parameterCount,
  nestingDepth,
  unitMaintainabilityIndex,
  fileLength,
  remoteCallWithoutTimeout,
  timeoutWrittenIntoCall,
  remoteCallsWithoutRetry,
  hardcodedCredentials,
  sqlInjection,
  commandInjection,
  dynamicEvaluation,
  weakCryptography,
  insecureDeserialization,
  tlsVerification,
  pathTraversal,
  requestForgery,
  missingLockfile,
  floatingVersions,
  remoteDependencies,
  missingContinuousIntegration,
  missingDependencyUpdates,
  missingSbom,
  missingSecretScanning,
  noAutomatedTests,
  noAdvancedTesting,
  decoderWithoutFuzzTarget,
  imageWithoutAlt,
  clickOnStaticElement,
  positiveTabIndex,
  unlabeledFormField,
  emptyControl,
  documentWithoutLanguage,
];

export function findRule(id: string): RuleDefinition | undefined {
  return ALL_RULES.find((rule) => rule.meta.id === id);
}
