Read Me file for GPlates data files used in "Back to the future: Testing different scenarios for the next supercontinental gathering"

Hannah S. Davies, Mattias, J.A. Green', and Joao C. Duarte

HSD: Departamento de Geologia, Faculdade de Ciencias da Universidade de Lisboa, Campo Grande, Edificio C6, Piso 4, 1749-016 - Lisboa, Portugal
JAMG: School of Ocean Sciences, Bangor University, Menai Bridge, United Kingdom
JCD: Instituto Dom Luiz, Faculdade de Ciencias da Universidade de Lisboa, Campo Grande, Edificio C1, Piso 1, 1749-016 - Lisboa, Portugal

Contact: hdavies@fc.ul.pt

Supplementary material

The data contained in these folders is the complete collection of the files used to create the figures and data for the paper Back to the Future. These files will allow the user to visualise four scenarios of the next supercontinental gathering.

###########################################
Files included:
(1) Rotation files - Tab delimited text code that contains the construction poles that dictate the motions of the continental polygons in each scenario
- (1. Pangea Ultima.rot)
- (2. Novopangea.rot)
- (3. Aurica.rot)
- (4. Amasia.rot)

(2) Ridges and Subduction zones (schematic) - schematically drawn polylines which describe subduction zones and ridges at each timeslice presented in the paper aforementioned
- (1. Pangea Ultima Ridges.gpml)
- (1. Pangea Ultima Subduction zones.gpml)
- (2. Novopangea Ridges.gpml)
- (2. Novopangea Subduction zones.gpml) 
- (3. Aurica Ridges.gpml)
- (3. Aurica Subduction zones.gpml)
- (4. Amasia Ridges.gpml)
- (4. Amasia Subduction zones.gpml)

(3) LLSVPs - polyline extents of Large Low Shear wave Velocity Provinces presented in Torsvik et al. (2016)
- (LLSVPs.gpml)

(4) Continental lithosphere extents - Continental lithosphere extents illustrated as annotated polygons (plate ids below) - (Matthews et al., 2016)
- (Matthews Cont. Lith. extents.gpml)

###########################################
Animations:
Each animation is a simplified version of the GPlates models. They contain only the continental lithosphere extents animated at 1 Million year increments until the end of their model (200/250 Ma). Files included:
- (1. Pangea Ultima.mov)
- (2. Novopangea.mov)
- (3. Aurica.mov)
- (4. Amasia.mov)

###########################################
General Information:

-	This data was created and used on GPlates 2.0
-	To open files in GPlates select file in the GPlates program, then select “open feature collection”, navigate to the files in one of the scenario folders e.g. Pangea Ultima, select all files pertaining to a scenario (recommended) and then open. For more detailed information on how to use the GPlates program see (https://sites.google.com/site/gplatestutorials/) for a list of tutorials.
-	To run a scenario at least one shapefile (.gpml) and one rotation file (.rot) must be opened in GPlates, the rotation file must refer to plate ids defined in the shapefile. We recommend simply loading every file in a folder, i.e. to properly visualise the Pangea Ultima scenario load: “1. Pangea Ultima Ridges.gpml, 1. Pangea Ultima Subduction zones.gpml, LLSVPs.gpml, Matthews Cont. Lith. Extents.gpml, and 1. Pangea Ultima.rot” Repeat for each scenario for best results. NB loading multiple scenarios is possible however “Matthews Cont. Lith. Extents” was made to work with each .rot file meaning loading multiple scenarios would simply add extra subduction zones, ridges and duplicates of the same continental extents.
-	The beginning of each scenario (present day) is set at “300” in GPlates, see below for an explanation.
-	Each scenario can be animated to a temporal resolution of 0.01 Ma or higher. The continents will “animate” however as the Subduction zones and ridges are static features, they will not animate, see below for further explanation.
-	Shapefiles are coloured by default in their plate id, this will mean the default view of the scenario in GPlates will be multicoloured. We recommend colouring by file, i.e. continents in all one colour, ridges in another etc.
-	All of the shapefiles in these folders can be edited, edits will NOT automatically save.

###########################################
Plate Identification numbers (id) used in this work:
North America: 101
Greenland: 102
South America: 201
Eurasia: 301
East Asia: 302
Africa: 701
Somali plate: 702
Australia: 801
East Antarctica: 802
West Antarctica: 803

NB: Subduction zones and ridges also have plate ids however these are simply for further identification and are not referred to in any rotation file used.

###########################################
Further explanations:

Timing of scenarios in GPlates:
GPlates is optimised for looking into the past. Typically, a user will begin at a prescribed point in the past and simulate forward to the present day, e.g. 420 – 0 Ma. The time bar in the program allows the user to set the time in this way, however it is absolute time, no negatives or positives. If the scenarios began at 0 and went “forwards” 300 it would’ve been both counterintuitive and the opposite normal functioning of the program. 

Plate Ids (identification numbers):
Each of the features in the program are annotated with a plate id. An informal standard of plate id exists, e.g. North America is 101, and this has been adhered to with the continent plate ids however because the subduction zone and ridge ids are not animated, and many are speculative they have been named and given a plate id logically i.e. subduction zones around Asia (plate id 301) have a plate id of 3##. 

.rot (rotation) files and how to manipulate/edit them:
Here follows a simple explanation of how to edit and write rotation files. For an explanation of how rotation files work, see the GPlates user information on (https://gplates.org).
Rotation files are written as tab delimited columns in .txt files which when saved as .rot files are recognisable by GPlates, the columns are as follows:
Plate id     Time     Latitude     Longitude     Angle     Conjugate plate id     Comment
Example 1:
701	50.0	64.28	10.32	-91.38	000	! Africa at 50 Ma, calculated interactively by GPlates		
Example 2: 
701	100.0	50.36	21.08	-75.68	000      ! Africa at 100 Ma, calculated interactively by GPlates 
Provided more than one line of values is provided, GPlates can animate the shapefile. Here GPlates will, beginning at 50, move any polygon or polyline with the plate id of 701 from example 1’s position to example 2’s position over 50 Ma. The code can be added to interactively in GPlates by moving the shapefile to a new position and applying the changes, as long as the time at which you are manipulating the shape is within that in the rotation file loaded. 
The rotation files provided allow manipulation and editing of any continental polygon between the times of 0 – 300. 

Animations; Continents, Ridges, Subduction zones and LLSVPs:
GPlates has the ability to “animate” shapefiles (.gpml). When a polygon or polyline is given a specific plate id and that id is referred to in a rotation file loaded in the program at the same time as the polyline or polygon shapefile then the feature will animate or move across the planet’s surface. This feature has been limited to continental polygons however because they are not dynamic features. 
Ridges and subduction zones have not been animated in any scenario, instead they have a pseudo-dynamic nature. Subduction zones and Ridges in the scenario change every 25 Ma, at each time slice analysis of the original scenarios and interpolation has been used to draw the development of each subduction zone and ridge. E.g. in the Aurica scenario subduction zones gradually spread across the coasts of the Atlantic while the Mid-Atlantic ridge slowly diminishes. Every 25 Ma the subduction zones have been drawn longer and the ridge has been drawn shorter.
LLSVPs have also not been animated. To animate or make these features pseudo-dynamic in the model was both too complex and out of the scope of this paper. The present day LLSVP extents remain stationary and unchanged for the duration of each scenario. 



