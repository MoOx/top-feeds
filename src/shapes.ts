import type { Catalog, CatalogIndex } from './api.ts'
import type {
  Check,
  CheckAnswer,
  SectionCheckAnswer,
  Kind,
  KindAnswer,
  OllamaReply,
  Section,
  SectionAnswer,
  Verdict,
  VerdictAnswer,
  VetAnswer,
  Vetting,
} from './classify.ts'
import type { Coverage } from './coverage.ts'
import type { Directory } from './directory.ts'
import type { Icon } from './icon.ts'
import type { Overrides } from './overrides.ts'
import type { Places } from './places.ts'
import type { Probe, Screening, Signal } from './probe.ts'
import type { GitHubSearch, HnSearch } from './sources.ts'

/**
 * Every shape read from outside the code (the model, the web, the cache, overrides.json) or
 * written for others (the API), by name. `npm run schema` generates their JSON Schemas from
 * these types into schemas.generated.json, which validate.ts checks data against.
 */
export type Shapes = {
  Catalog: Catalog
  CatalogIndex: CatalogIndex
  Check: Check
  CheckAnswer: CheckAnswer
  Coverage: Coverage
  SectionCheckAnswer: SectionCheckAnswer
  Directory: Directory
  GitHubSearch: GitHubSearch
  HnSearch: HnSearch
  Icon: Icon
  Kind: Kind
  KindAnswer: KindAnswer
  OllamaReply: OllamaReply
  Overrides: Overrides
  Places: Places
  Probe: Probe
  Screening: Screening
  Section: Section
  SectionAnswer: SectionAnswer
  Signal: Signal
  Verdict: Verdict
  VerdictAnswer: VerdictAnswer
  VetAnswer: VetAnswer
  Vetting: Vetting
}
