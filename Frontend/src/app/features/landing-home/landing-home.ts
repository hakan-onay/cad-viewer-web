import { ChangeDetectionStrategy, Component } from "@angular/core";
import { RouterLink } from "@angular/router";

@Component({
  selector: "app-landing-home",
  imports: [RouterLink],
  templateUrl: "./landing-home.html",
  styleUrl: "./landing-home.scss",
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LandingHome {}
