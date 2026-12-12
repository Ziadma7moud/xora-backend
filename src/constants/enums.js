// Read from the contract, so the models can never drift from it.
import { schemas } from '../config/openapi.js';

export const STAFF_ROLES = schemas.StaffRole.enum;
export const USER_STATUSES = schemas.UserStatus.enum;
export const PERMISSIONS = schemas.Permission.enum;
export const GENDERS = schemas.Gender.enum;
export const PRIORITIES = schemas.Priority.enum;
export const VISIT_STATUSES = schemas.VisitStatus.enum;
export const IMAGING_STATUSES = schemas.ImagingStatus.enum;
export const ANALYSIS_STATUSES = schemas.AnalysisStatus.enum;
export const VIEWS = schemas.View.enum;
export const SIDES = schemas.Side.enum;
export const SEVERITIES = schemas.Severity.enum;
export const DISPOSITIONS = schemas.Disposition.enum;
export const AI_COMPARISONS = schemas.AiComparison.enum;
export const BLOOD_TYPES = schemas.BloodType.enum;
export const PREGNANCY_STATUSES = schemas.PregnancyStatus.enum;
export const SMOKING = schemas.Smoking.enum;
export const ROUTES = schemas.Route.enum;
export const NOTIFICATION_TYPES = schemas.Notification.properties.type.enum;
export const TIMELINE_EVENTS = schemas.TimelineEvent.properties.event.enum;
export const ACTIVITY_RESULTS = schemas.ActivityLog.properties.result.enum;

export const PHONE_PATTERN = new RegExp(schemas.EgyptPhone.pattern);
export const NATIONAL_ID_PATTERN = new RegExp(schemas.PatientInput.properties.nationalId.pattern);

export const CLOSED_VISIT_STATUSES = ['completed', 'cancelled'];
export const OPEN_VISIT_STATUSES = VISIT_STATUSES.filter((s) => !CLOSED_VISIT_STATUSES.includes(s));
