++ find w/osf -type f '(' -iname '*readme*' -o -iname '*.md' ')'
++ head -5
+ for f in $(find w/osf -type f \( -iname '*readme*' -o -iname '*.md' \) | head -5)
+ echo '== w/osf/The_climates_of_Earths_next_supercontinent/README.txt'
== w/osf/The_climates_of_Earths_next_supercontinent/README.txt
+ head -c 6000 w/osf/The_climates_of_Earths_next_supercontinent/README.txt
2021/03/26 Michael.J.Way@nasa.gov

Directories (ACC,AIJ,AGC) contain NetCDF GCM output files used in the analysis and plots.
	They are the mean of the last 10 years of each run.

FIGS directory: Scripts used to generate figures and figures themselves.

RUNDECKS: Rundecks (configuration files) used to generate simulations.

RSF: Checkpoint-restart files from the end of each run

INPUT_FILES: Boundary Condition files not found in the default input_files that come with ROCKE-3D/Planet_1.0

ROCKE-3D is open source and can be downloaded from here:
https://simplex.giss.nasa.gov/gcm/ROCKE-3D/
