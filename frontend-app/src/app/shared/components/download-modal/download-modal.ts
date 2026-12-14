import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { RouterLink } from '@angular/router';
import { DOWNLOAD_REWARD_TIERS } from '../../../core/constants/download.constants';

/** Popup xác nhận tải xuống và popup hết lượt. Chỉ hiển thị, việc tải và trừ lượt do trang cha lo. */
@Component({
  selector: 'app-download-modal',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink],
  templateUrl: './download-modal.html',
  styleUrl: './download-modal.css',
})
export class DownloadModal {
  readonly confirming = input(false);
  readonly noCredits = input(false);
  /** null = lượt tải này bị trừ lượt. */
  readonly freeReason = input<'admin' | 'author' | null>(null);
  readonly fileName = input('');
  readonly fileType = input('');
  readonly creditsLeft = input<number | null>(null);
  readonly creditsAfter = input<number | null>(null);
  readonly savePickerSupported = input(false);

  readonly confirmed = output<void>();
  readonly cancelled = output<void>();
  readonly creditsClosed = output<void>();

  protected readonly rewardTiers = DOWNLOAD_REWARD_TIERS;
}
