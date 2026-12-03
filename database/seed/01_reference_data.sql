-- Reference data: ambulance capability classes, medical departments and
-- incident types that map each emergency to a department and a minimum class.

INSERT INTO ambulance_type (name, level) VALUES
    ('BLS', 1), ('ALS', 2), ('ICU', 3);

INSERT INTO department (name) VALUES
    ('Trauma'), ('Cardiology'), ('ICU'), ('Neurology'),
    ('Orthopedics'), ('General Surgery'), ('Obstetrics'), ('Burns'),
    ('Pediatrics'), ('Psychiatry');

INSERT INTO incident_type (name, required_dept_id, min_ambulance_type_id)
SELECT 'Cardiac arrest', d.dept_id, (SELECT ambulance_type_id FROM ambulance_type WHERE name = 'ALS')
FROM department d WHERE d.name = 'Cardiology';

INSERT INTO incident_type (name, required_dept_id, min_ambulance_type_id)
SELECT 'Chest pain', d.dept_id, (SELECT ambulance_type_id FROM ambulance_type WHERE name = 'BLS')
FROM department d WHERE d.name = 'Cardiology';

INSERT INTO incident_type (name, required_dept_id, min_ambulance_type_id)
SELECT 'Road accident', d.dept_id, (SELECT ambulance_type_id FROM ambulance_type WHERE name = 'ALS')
FROM department d WHERE d.name = 'Trauma';

INSERT INTO incident_type (name, required_dept_id, min_ambulance_type_id)
SELECT 'Major trauma', d.dept_id, (SELECT ambulance_type_id FROM ambulance_type WHERE name = 'ICU')
FROM department d WHERE d.name = 'Trauma';

INSERT INTO incident_type (name, required_dept_id, min_ambulance_type_id)
SELECT 'Stroke', d.dept_id, (SELECT ambulance_type_id FROM ambulance_type WHERE name = 'ALS')
FROM department d WHERE d.name = 'Neurology';

INSERT INTO incident_type (name, required_dept_id, min_ambulance_type_id)
SELECT 'Respiratory failure', d.dept_id, (SELECT ambulance_type_id FROM ambulance_type WHERE name = 'ICU')
FROM department d WHERE d.name = 'ICU';

INSERT INTO incident_type (name, required_dept_id, min_ambulance_type_id)
SELECT 'Fracture', d.dept_id, (SELECT ambulance_type_id FROM ambulance_type WHERE name = 'BLS')
FROM department d WHERE d.name = 'Orthopedics';

INSERT INTO incident_type (name, required_dept_id, min_ambulance_type_id)
SELECT 'Appendicitis', d.dept_id, (SELECT ambulance_type_id FROM ambulance_type WHERE name = 'BLS')
FROM department d WHERE d.name = 'General Surgery';

INSERT INTO incident_type (name, required_dept_id, min_ambulance_type_id)
SELECT 'Obstetric emergency', d.dept_id, (SELECT ambulance_type_id FROM ambulance_type WHERE name = 'ALS')
FROM department d WHERE d.name = 'Obstetrics';

INSERT INTO incident_type (name, required_dept_id, min_ambulance_type_id)
SELECT 'Burn injury', d.dept_id, (SELECT ambulance_type_id FROM ambulance_type WHERE name = 'ICU')
FROM department d WHERE d.name = 'Burns';

INSERT INTO incident_type (name, required_dept_id, min_ambulance_type_id)
SELECT 'Seizure', d.dept_id, (SELECT ambulance_type_id FROM ambulance_type WHERE name = 'BLS')
FROM department d WHERE d.name = 'Neurology';

INSERT INTO incident_type (name, required_dept_id, min_ambulance_type_id)
SELECT 'Pediatric emergency', d.dept_id, (SELECT ambulance_type_id FROM ambulance_type WHERE name = 'ALS')
FROM department d WHERE d.name = 'Pediatrics';
