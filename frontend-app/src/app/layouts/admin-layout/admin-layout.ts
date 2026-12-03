import { ChangeDetectionStrategy, Component } from '@angular/core';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { AiChat } from '../../features/ai-chat/ai-chat';
import { Breadcrumb } from '../../shared/components/breadcrumb/breadcrumb';
import { AccountMenu } from '../account-menu/account-menu';

/**
 * Khung dashboard admin: rail chức năng cố định + topbar chỉ có menu tài khoản.
 * Không có lối quay lại giao diện sinh viên.
 */
@Component({
  selector: 'app-admin-layout',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterOutlet, RouterLink, RouterLinkActive, AccountMenu, Breadcrumb, AiChat],
  templateUrl: './admin-layout.html',
  styleUrl: './admin-layout.css',
})
export class AdminLayout {}
