import { ChangeDetectionStrategy, ChangeDetectorRef, Component, Input, OnInit, inject } from '@angular/core';
import { PluginConfig } from '@homebridge/plugin-ui-utils/ui.interface';
import { DisplayChoice, displayChoices, toggleDisplay } from '../../../../src/cast/display-choices';

/** Picks the Google displays to show the doorbell on when it is pressed: the doorbellDisplays setting */
@Component({
  selector: 'app-doorbell-displays',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="card mt-3">
      <div class="card-body p-3">
        <h5 class="card-title">Show the doorbell on these displays when it is pressed</h5>
        <p class="text-muted small mb-2">
          Nest Hubs and Chromecasts on the same network as Homebridge. Google's own automations can't do this for a
          doorbell that isn't a Nest one.
        </p>
        @if (searching) {
          <p class="mb-2">Looking for displays…</p>
        } @else {
          @for (display of choices; track display.name) {
            <div class="form-check">
              <input class="form-check-input" type="checkbox" [id]="'display-' + $index" [checked]="display.chosen"
                (change)="toggle(display, $any($event.target).checked)" />
              <label class="form-check-label" [for]="'display-' + $index">
                {{ display.name }}
                @if (!display.found) {
                  <span class="badge bg-warning text-dark ms-1">not found</span>
                }
              </label>
            </div>
          } @empty {
            <p class="mb-2">No displays were found on the network.</p>
          }
        }
        <button class="btn btn-sm btn-outline-primary mt-2" [disabled]="searching" (click)="search()">Look again</button>
      </div>
    </div>
  `,
})
export class DoorbellDisplaysComponent implements OnInit {
  private cdr = inject(ChangeDetectorRef);

  @Input({ required: true }) pluginConfig!: PluginConfig;

  public choices: DisplayChoice[] = [];
  public searching = false;
  private found: string[] = [];

  ngOnInit(): void {
    void this.search();
  }

  async search(): Promise<void> {
    this.searching = true;
    this.cdr.markForCheck();
    try {
      const displays: { name: string }[] = await window.homebridge.request('/displays');
      this.found = displays.map(x => x.name);
    } catch {
      this.found = [];
      window.homebridge.toast.error('Could not look for displays on the network', 'Error');
    }
    this.searching = false;
    this.refresh();
  }

  async toggle(display: DisplayChoice, on: boolean): Promise<void> {
    this.pluginConfig.doorbellDisplays = toggleDisplay(this.pluginConfig.doorbellDisplays, display.name, on);
    this.refresh();
    await window.homebridge.updatePluginConfig([this.pluginConfig]);
  }

  private refresh(): void {
    this.choices = displayChoices(this.found, this.pluginConfig.doorbellDisplays);
    this.cdr.markForCheck();
  }
}
