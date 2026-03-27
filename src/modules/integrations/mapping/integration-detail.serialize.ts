import type { IntegrationRecordDetail } from './integration-detail.builder';
import type { IntegrationRecordDetailDto } from './dto/integration-sync-response.dto';

/** API layer: detail union is JSON-serializable and matches {@link IntegrationRecordDetailDto}. */
export function integrationDetailToDto(
  detail: IntegrationRecordDetail | undefined,
): IntegrationRecordDetailDto | undefined {
  return detail as IntegrationRecordDetailDto | undefined;
}
