import {
  Component,
  computed,
  effect,
  ElementRef,
  inject,
  input,
  output,
  signal,
  viewChild
} from '@angular/core';
import {
  ReportCategoryNames,
  ReportType,
  Report,
  RunValidationReview
} from '@momentum/constants';
import { DialogService } from '@openng/optimus-ui/dynamicdialog';
import { MessageService } from '@openng/optimus-ui/api';
import { AdminService } from '../../../../services/data/admin.service';
import { UpdateReportDialogComponent } from '../update-report-dialog/update-report-dialog.component';
import { RouterLink } from '@angular/router';
import { DatePipe } from '@angular/common';
import { AvatarComponent } from '../../../../components/avatar/avatar.component';
import { IconComponent } from '../../../../icons';
import { TooltipDirective } from '../../../../directives/tooltip.directive';

const ReviewText: Record<RunValidationReview, string> = {
  [RunValidationReview.DESYNC]: 'Desync',
  [RunValidationReview.CHEATED]: 'Cheated'
};

@Component({
  selector: 'm-queued-report',
  imports: [
    RouterLink,
    AvatarComponent,
    IconComponent,
    TooltipDirective,
    DatePipe
  ],
  templateUrl: './queued-report.component.html'
})
export class QueuedReportComponent {
  private readonly dialogService = inject(DialogService);
  private readonly adminService = inject(AdminService);
  private readonly messageService = inject(MessageService);

  readonly report = input.required<Report>();
  readonly reportUpdate = output<Report>();

  readonly messageText = viewChild<ElementRef<HTMLElement>>('messageText');
  readonly resolutionMessageText = viewChild<ElementRef<HTMLElement>>(
    'resolutionMessageText'
  );

  protected readonly typeInfo = computed(() => {
    const report = this.report();
    switch (report.type) {
      case ReportType.USER_PROFILE_REPORT:
        return { text: 'User Profile Report', url: '/profile/' + report.data };
      case ReportType.MAP_REPORT:
        return { text: 'Map Report', url: '/maps/' + report.data };
      case ReportType.MAP_COMMENT_REPORT:
        return { text: 'Map Comment Report', url: '/' };
      case ReportType.PLAYER_REPORT:
        return { text: 'Player Report', url: '/profile/' + report.data };
      case ReportType.RUN_VALIDATION_REPORT:
        return { text: 'Run Validation Report', url: '' };
      default:
        return { text: undefined, url: '' };
    }
  });

  protected readonly categoryText = computed(() =>
    ReportCategoryNames.get(this.report().category)
  );

  protected readonly reviewText = computed(
    () => ReviewText[this.report().targetRunValidation?.review]
  );

  protected readonly messageExpanded = signal(false);
  protected readonly resolutionMessageExpanded = signal(false);
  protected readonly messageOverflows = signal(false);
  protected readonly resolutionMessageOverflows = signal(false);

  constructor() {
    // The queue reuses a row for another report when its list changes
    effect(() => {
      this.report();
      this.messageExpanded.set(false);
      this.resolutionMessageExpanded.set(false);

      // Deferred a tick so the report is rendered. Measured while collapsed
      // (line-clamp-2 applied), so scrollHeight exceeding clientHeight means
      // the text is actually being truncated.
      setTimeout(() => {
        this.messageOverflows.set(this.isOverflowing(this.messageText()));
        this.resolutionMessageOverflows.set(
          this.isOverflowing(this.resolutionMessageText())
        );
      });
    });
  }

  private isOverflowing(ref: ElementRef<HTMLElement>): boolean {
    const el = ref?.nativeElement;
    return !!el && el.scrollHeight > el.clientHeight;
  }

  toggleMessage() {
    if (this.messageOverflows()) this.messageExpanded.update((v) => !v);
  }

  toggleResolutionMessage() {
    if (this.resolutionMessageOverflows()) {
      this.resolutionMessageExpanded.update((v) => !v);
    }
  }

  downloadValidationFile() {
    const { id } = this.report().targetRunValidation;
    this.adminService.getRunValidationFile(id).subscribe({
      next: (file) => {
        const a = document.createElement('a');
        a.href = URL.createObjectURL(file);
        a.download = `validation-${id}.mvr`;
        a.click();
        URL.revokeObjectURL(a.href);
      },
      error: (error) =>
        this.messageService.add({
          severity: 'error',
          summary: 'Failed to download the validation file',
          detail: error.message
        })
    });
  }

  update() {
    this.dialogService
      .open(UpdateReportDialogComponent, {
        header: 'Update Report',
        data: { report: this.report() },
        style: { 'min-width': 'min(600px, 95vw)' }
      })
      .onClose.subscribe((report) => {
        if (report) this.reportUpdate.emit(report);
      });
  }
}
