import { AuthAlert } from './auth-alert';
import { AuthField } from './auth-field';
import { AuthPage } from './auth-page';
import { AuthSubmit } from './auth-submit';

export { AuthAlert, AuthField, AuthPage, AuthSubmit };
export { AuthNotice, createAuthNotice } from './auth-notice';

/** Thêm vào `imports` của component trang auth: imports: [ReactiveFormsModule, RouterLink, AUTH_FORM] */
export const AUTH_FORM = [AuthPage, AuthField, AuthAlert, AuthSubmit] as const;